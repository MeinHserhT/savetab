import {
  Folder,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
  MAX_ORDER_INDEX,
  MAX_VIDEO_DURATION_LENGTH,
  TabGroupColor,
} from './types';
import {
  MAX_FOLDER_DEPTH,
  MAX_FOLDER_NAME_BYTES,
  clampHttpStatus,
  decodeHtmlEntities,
  isLinkStatus,
  normalizeLinkUrlKey,
  sanitizeFaviconUrl,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  sanitizeLinkTags,
  sanitizeOriginalTitle,
  toHttpUrlOrEmpty,
  truncateUtf8,
} from './kanban-rules';
import {
  mapChromeColorToTabGroupColor,
  pickNextTabGroupColor,
} from './tab-ui-helpers';
import {
  cleanTrackingUrl,
  isLikelyTruncatedUrl,
  isUrlLikeLabel,
  stripTrailingUrlPunctuation,
} from './url-cleaner';

export const MAX_DROP_FILE_BYTES = 15 * 1024 * 1024;

export interface ParsedTabItem {
  url: string;
  originalUrl?: string;
  title?: string;
  tags?: string[];
  description?: string;
  unwrappedFrom?: string[];
  removedParams?: string[];
  wasCleaned?: boolean;
}

export interface ParseTabGroupOptions {
  cleanUrls?: boolean;
}

export interface ParsedTabGroupSection {
  tempId?: string;
  parentTempId?: string | null;
  groupName?: string;
  color?: TabGroupColor;
  tabs: ParsedTabItem[];
}

export interface ParsedBackupFolder {
  id: string;
  name: string;
  parent_id: string | null;
  order_index: number;
  color?: TabGroupColor;
  collapsed?: boolean;
  pinned?: boolean;
}

export interface ParsedBackupLink {
  id?: string;
  folder_id: string | null;
  url: string;
  domain?: string;
  title?: string;
  original_title?: string | null;
  description?: string;
  image_url?: string | null;
  favicon?: string;
  status?: LinkStatus;
  order_index?: number;
  reading_minutes?: number;
  video_duration?: string | null;
  channel_name?: string | null;
  tags?: string[];
  scrape_status?: 'ok' | 'degraded' | 'manual';
  http_status?: number | null;
  pinned?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ParsedTabFlowBackup {
  folders: ParsedBackupFolder[];
  links: ParsedBackupLink[];
}

export interface ParsedTabGroupDrop {
  groupName?: string;
  color?: TabGroupColor;
  tabs: ParsedTabItem[];
  isGroupPayload: boolean;
  isFolderPayload?: boolean;
  isStructuredBookmark?: boolean;
  duplicateInInputCount?: number;
  skippedTruncatedCount?: number;
  groups?: ParsedTabGroupSection[];
  backup?: ParsedTabFlowBackup;
}

function deduplicateParsedTabsWithStats(items: ParsedTabItem[]): {
  tabs: ParsedTabItem[];
  duplicateCount: number;
} {
  const byKey = new Map<string, ParsedTabItem>();
  let duplicateCount = 0;
  for (const item of items) {
    const key = normalizeLinkUrlKey(item.url) || item.url.trim().toLowerCase();
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
    } else {
      duplicateCount += 1;
      if (!existing.title && item.title) {
        byKey.set(key, { ...existing, title: item.title });
      }
    }
  }
  return { tabs: Array.from(byKey.values()), duplicateCount };
}

function deduplicateParsedTabs(items: ParsedTabItem[]): ParsedTabItem[] {
  return deduplicateParsedTabsWithStats(items).tabs;
}

type ResolvedCandidateUrl =
  | { kind: 'ok'; item: ParsedTabItem }
  | { kind: 'truncated' }
  | { kind: 'invalid' };

function buildResolvedTabItem(
  normalizedRawUrl: string,
  cleanUrls: boolean,
  structured = false
): ResolvedCandidateUrl {
  if (!structured && isLikelyTruncatedUrl(normalizedRawUrl)) {
    return { kind: 'truncated' };
  }
  if (!cleanUrls) {
    return {
      kind: 'ok',
      item: { url: normalizedRawUrl },
    };
  }
  const cleaned = cleanTrackingUrl(normalizedRawUrl);
  if (!structured && isLikelyTruncatedUrl(cleaned.url)) {
    return { kind: 'truncated' };
  }
  return {
    kind: 'ok',
    item: {
      url: cleaned.url,
      ...(cleaned.changed
        ? {
            originalUrl: cleaned.originalUrl,
            unwrappedFrom: cleaned.unwrappedFrom,
            removedParams: cleaned.removedParams,
            wasCleaned: true,
          }
        : {}),
    },
  };
}

function resolveCandidateUrl(
  raw: string,
  cleanUrls = true,
  options?: { structured?: boolean }
): ResolvedCandidateUrl {
  const structured = Boolean(options?.structured);
  const trimmed = structured
    ? raw.trim()
    : stripTrailingUrlPunctuation(raw.trim().replace(/^[<("']+/, ''));
  if (!trimmed) return { kind: 'invalid' };

  if (!structured && isLikelyTruncatedUrl(trimmed)) {
    return { kind: 'truncated' };
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  if (hasScheme) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { kind: 'invalid' };
      }
      if (!parsed.hostname) {
        return { kind: 'invalid' };
      }
      return buildResolvedTabItem(parsed.toString(), cleanUrls, structured);
    } catch {
      return { kind: 'invalid' };
    }
  }

  // Reject opaque schemes like mailto:, javascript:, data:.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)/.test(trimmed) || /\s/.test(trimmed)) {
    return { kind: 'invalid' };
  }

  // Accept scheme-less `host:port` (including localhost:3000) and dotted domains with optional / ? #.
  const isSchemeLessHostPort =
    /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*:\d{1,5}(?:[/?#].*)?$/.test(trimmed);
  const isSchemeLessDomain =
    /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:[/?#].*)?$/.test(trimmed);
  if (isSchemeLessHostPort || isSchemeLessDomain) {
    try {
      const withHttps = new URL(`https://${trimmed}`);
      return buildResolvedTabItem(withHttps.toString(), cleanUrls, structured);
    } catch {
      return { kind: 'invalid' };
    }
  }
  return { kind: 'invalid' };
}

function normalizeCandidateUrl(raw: string, cleanUrls = true): string | null {
  const resolved = resolveCandidateUrl(raw, cleanUrls);
  return resolved.kind === 'ok' ? resolved.item.url : null;
}

function parseTabFlowBackupObject(
  obj: Record<string, unknown>
): ParsedTabFlowBackup | null {
  if (!Array.isArray(obj.folders) || !Array.isArray(obj.links)) {
    return null;
  }

  const rawFolders: Folder[] = [];
  const seenFolderIds = new Set<string>();
  obj.folders.forEach((rawFolder, index) => {
    if (!rawFolder || typeof rawFolder !== 'object') return;
    const rec = rawFolder as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) return;
    const id = rec.id.trim();
    if (seenFolderIds.has(id)) return;
    seenFolderIds.add(id);

    const name =
      sanitizeFolderNameInput(
        typeof rec.name === 'string' ? rec.name : '',
        MAX_FOLDER_NAME_BYTES
      ) || 'Untitled Group';
    const parentId =
      typeof rec.parent_id === 'string' && rec.parent_id.trim()
        ? rec.parent_id.trim()
        : null;
    const orderIndex =
      typeof rec.order_index === 'number' && Number.isFinite(rec.order_index)
        ? Math.max(0, Math.min(MAX_ORDER_INDEX, rec.order_index))
        : index;
    const color =
      typeof rec.color === 'string'
        ? mapChromeColorToTabGroupColor(rec.color)
        : undefined;

    rawFolders.push({
      id,
      user_id: 'usr-backup',
      name,
      parent_id: parentId,
      order_index: orderIndex,
      color,
      collapsed: typeof rec.collapsed === 'boolean' ? rec.collapsed : false,
      ...(rec.pinned === true ? { pinned: true } : {}),
    });
  });

  const sanitizedFolders = sanitizeFolderHierarchy(rawFolders);
  const validFolderIds = new Set(sanitizedFolders.map((f) => f.id));
  const folders: ParsedBackupFolder[] = sanitizedFolders.map((f) => ({
    id: f.id,
    name: f.name,
    parent_id: f.parent_id,
    order_index: f.order_index,
    ...(f.color ? { color: f.color } : {}),
    ...(typeof f.collapsed === 'boolean' ? { collapsed: f.collapsed } : {}),
    ...(f.pinned === true ? { pinned: true } : {}),
  }));

  const links: ParsedBackupLink[] = [];
  const seenLaneUrlKeys = new Set<string>();
  obj.links.forEach((rawLink, index) => {
    if (!rawLink || typeof rawLink !== 'object') return;
    const rec = rawLink as Record<string, unknown>;
    const candidateUrl =
      typeof rec.url === 'string'
        ? toHttpUrlOrEmpty(rec.url, MAX_LINK_URL_LENGTH)
        : '';
    if (!candidateUrl) return;
    const folderId =
      typeof rec.folder_id === 'string' && validFolderIds.has(rec.folder_id.trim())
        ? rec.folder_id.trim()
        : null;
    const urlKey = normalizeLinkUrlKey(candidateUrl) || candidateUrl.toLowerCase();
    const laneUrlKey = `${folderId ?? '__ungrouped__'}::${urlKey}`;
    if (seenLaneUrlKeys.has(laneUrlKey)) return;
    seenLaneUrlKeys.add(laneUrlKey);

    const tags = sanitizeLinkTags(rec.tags);
    const rawImage =
      typeof rec.image_url === 'string' ? toHttpUrlOrEmpty(rec.image_url) : '';
    const favicon = sanitizeFaviconUrl(rec.favicon, '') || undefined;
    const orderIndex =
      typeof rec.order_index === 'number' && Number.isFinite(rec.order_index)
        ? Math.max(0, Math.min(MAX_ORDER_INDEX, rec.order_index))
        : index;
    const readingMinutes =
      typeof rec.reading_minutes === 'number' &&
      Number.isFinite(rec.reading_minutes)
        ? Math.max(0, Math.min(1000, Math.round(rec.reading_minutes)))
        : undefined;

    let derivedDomain: string | undefined;
    try {
      derivedDomain =
        truncateUtf8(
          new URL(candidateUrl).hostname.replace(/^www\./i, ''),
          MAX_LINK_DOMAIN_LENGTH
        ).trim() || undefined;
    } catch {
      derivedDomain = undefined;
    }

    const originalTitle = sanitizeOriginalTitle(
      typeof rec.original_title === 'string' ? rec.original_title : null
    );
    const httpStatus = clampHttpStatus(rec.http_status);

    links.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : undefined,
      folder_id: folderId,
      url: candidateUrl,
      domain: derivedDomain,
      title:
        typeof rec.title === 'string' && rec.title.trim()
          ? truncateUtf8(rec.title.trim(), MAX_LINK_TITLE_LENGTH).trim() || undefined
          : undefined,
      ...(originalTitle ? { original_title: originalTitle } : {}),
      description:
        typeof rec.description === 'string'
          ? truncateUtf8(rec.description, MAX_LINK_DESCRIPTION_LENGTH)
          : undefined,
      image_url: rawImage || null,
      favicon,
      status: isLinkStatus(rec.status) ? rec.status : undefined,
      order_index: orderIndex,
      reading_minutes: readingMinutes,
      video_duration:
        typeof rec.video_duration === 'string' && rec.video_duration.trim()
          ? truncateUtf8(rec.video_duration.trim(), MAX_VIDEO_DURATION_LENGTH).trim() || null
          : null,
      channel_name:
        typeof rec.channel_name === 'string' && rec.channel_name.trim()
          ? truncateUtf8(rec.channel_name.trim(), MAX_CHANNEL_NAME_LENGTH).trim() || null
          : null,
      tags,
      scrape_status:
        rec.scrape_status === 'ok' ||
        rec.scrape_status === 'degraded' ||
        rec.scrape_status === 'manual'
          ? rec.scrape_status
          : undefined,
      ...(httpStatus !== null ? { http_status: httpStatus } : {}),
      ...(rec.pinned === true ? { pinned: true } : {}),
      created_at:
        typeof rec.created_at === 'string' && rec.created_at.trim()
          ? rec.created_at.trim()
          : undefined,
      updated_at:
        typeof rec.updated_at === 'string' && rec.updated_at.trim()
          ? rec.updated_at.trim()
          : undefined,
    });
  });

  if (folders.length === 0 && links.length === 0) {
    return null;
  }

  return { folders, links };
}

/**
 * Parses a TabFlow JSON backup payload, preserving folder hierarchy (`parent_id`),
 * empty folders, and full link metadata (`tags`, `description`, `status`, video fields, etc.).
 */
export function parseTabFlowBackupJson(raw: string): ParsedTabFlowBackup | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parseTabFlowBackupObject(parsed as Record<string, unknown>);
  } catch {
    return null;
  }
}

const GENERIC_ANCHOR_LABELS = new Set([
  'link',
  'here',
  'click here',
  'more',
  'read more',
  'learn more',
  'view',
  'open',
  'source',
  'details',
  'website',
  'homepage',
  'this',
]);

function isUsableAnchorTitle(raw: string | undefined, resolvedUrl: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  if (trimmed === resolvedUrl) return false;
  if (isUrlLikeLabel(trimmed)) return false;
  if (GENERIC_ANCHOR_LABELS.has(trimmed.toLowerCase())) return false;
  return true;
}

const BOOKMARK_ROOT_CONTAINERS = new Set([
  'root________',
  'menu________',
  'toolbar_____',
  'unfiled_____',
  'mobile______',
  'bookmarks bar',
  'bookmarks toolbar',
  'bookmarks menu',
  'other bookmarks',
  'mobile bookmarks',
  'favorites bar',
  'synced bookmarks',
]);

function extractSectionsFromChromeBookmarkTreeNode(
  node: unknown,
  sections: ParsedTabGroupSection[],
  cleanUrls = true,
  parentTempId: string | null = null,
  depth = 0,
  seqRef: { count: number } = { count: 0 }
): void {
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;

  if (Array.isArray(obj.children)) {
    const directTabs: ParsedTabItem[] = [];
    for (const child of obj.children) {
      if (!child || typeof child !== 'object') continue;
      const c = child as Record<string, unknown>;
      // Support both Chrome (`url`) and Firefox (`uri`) JSON bookmark nodes.
      const rawCandidate =
        typeof c.url === 'string'
          ? c.url
          : typeof c.uri === 'string'
          ? c.uri
          : null;
      if (rawCandidate) {
        const resolved = resolveCandidateUrl(rawCandidate, cleanUrls, {
          structured: true,
        });
        if (resolved.kind === 'ok') {
          const rawTitle =
            typeof c.name === 'string' && c.name.trim()
              ? c.name.trim()
              : typeof c.title === 'string' && c.title.trim()
              ? c.title.trim()
              : undefined;
          const rawTags =
            typeof c.tags === 'string'
              ? sanitizeLinkTags(c.tags.split(','))
              : Array.isArray(c.tags)
              ? sanitizeLinkTags(
                  c.tags.filter((t): t is string => typeof t === 'string')
                )
              : [];
          directTabs.push({
            ...resolved.item,
            title: isUsableAnchorTitle(rawTitle, resolved.item.url)
              ? rawTitle
              : undefined,
            ...(rawTags.length > 0 ? { tags: rawTags } : {}),
          });
        }
      }
    }

    const uniqueDirect = deduplicateParsedTabs(directTabs);
    const folderName =
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim()
        : typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim()
        : undefined;
    const guid = typeof obj.guid === 'string' ? obj.guid.trim().toLowerCase() : '';
    const isRootContainer =
      depth === 0 &&
      (!folderName ||
        BOOKMARK_ROOT_CONTAINERS.has(folderName.toLowerCase()) ||
        BOOKMARK_ROOT_CONTAINERS.has(guid));

    const childContainers = obj.children.filter(
      (child): child is Record<string, unknown> =>
        Boolean(
          child &&
            typeof child === 'object' &&
            Array.isArray((child as Record<string, unknown>).children)
        )
    );

    let nextParentId = parentTempId;
    let nextDepth = depth;
    let sectionIndex = -1;
    let createdTempId: string | null = null;

    if (!isRootContainer && (uniqueDirect.length > 0 || childContainers.length > 0)) {
      const clampedDepth = Math.min(MAX_FOLDER_DEPTH, depth + 1);
      const tempId = `bm-json-${++seqRef.count}`;
      createdTempId = tempId;
      sectionIndex = sections.length;
      sections.push({
        tempId,
        parentTempId,
        groupName: folderName,
        tabs: uniqueDirect,
      });
      nextParentId = clampedDepth < MAX_FOLDER_DEPTH ? tempId : parentTempId;
      nextDepth = clampedDepth;
    } else if (uniqueDirect.length > 0) {
      const tempId = `bm-json-${++seqRef.count}`;
      sections.push({
        tempId,
        parentTempId: null,
        groupName: folderName,
        tabs: uniqueDirect,
      });
    }

    const beforeChildrenCount = sections.length;
    for (const child of childContainers) {
      extractSectionsFromChromeBookmarkTreeNode(
        child,
        sections,
        cleanUrls,
        nextParentId,
        nextDepth,
        seqRef
      );
    }

    // Drop an empty intermediate folder unless a newly added descendant section attaches under it.
    if (sectionIndex !== -1 && uniqueDirect.length === 0) {
      const hasAttachedChild =
        createdTempId !== null &&
        sections
          .slice(beforeChildrenCount)
          .some((sec) => sec.parentTempId === createdTempId);
      if (!hasAttachedChild) {
        sections.splice(sectionIndex, 1);
      }
    }
  }
}

function parseSingleJsonGroupSection(
  obj: Record<string, unknown>,
  cleanUrls = true
): ParsedTabGroupSection | null {
  const rawTabs = Array.isArray(obj.tabs)
    ? obj.tabs
    : Array.isArray(obj.links)
    ? obj.links
    : Array.isArray(obj.urls)
    ? obj.urls
    : null;

  if (!rawTabs) return null;

  const tabs: ParsedTabItem[] = [];
  for (const item of rawTabs) {
    const rawCandidate =
      typeof item === 'string'
        ? item
        : typeof (item as Record<string, unknown>)?.url === 'string'
        ? ((item as Record<string, unknown>).url as string)
        : null;
    if (!rawCandidate) continue;
    const resolved = resolveCandidateUrl(rawCandidate, cleanUrls, {
      structured: true,
    });
    if (resolved.kind === 'ok') {
      const rawTitle =
        typeof item === 'object' && item !== null
          ? (item as Record<string, unknown>).title ??
            (item as Record<string, unknown>).name
          : undefined;
      const trimmedTitle =
        typeof rawTitle === 'string' && rawTitle.trim()
          ? rawTitle.trim()
          : undefined;
      tabs.push({
        ...resolved.item,
        title:
          trimmedTitle && !isUrlLikeLabel(trimmedTitle)
            ? trimmedTitle
            : undefined,
      });
    }
  }

  const uniqueTabs = deduplicateParsedTabs(tabs);
  const groupName =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : typeof obj.groupName === 'string' && obj.groupName.trim()
      ? obj.groupName.trim()
      : typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim()
      : undefined;

  const color = mapChromeColorToTabGroupColor(
    typeof obj.color === 'string' ? obj.color : undefined
  );

  if (uniqueTabs.length === 0 && !groupName) return null;

  return {
    groupName,
    color,
    tabs: uniqueTabs,
  };
}

function tryParseJsonGroupPayload(
  raw: string,
  cleanUrls = true
): ParsedTabGroupDrop | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const groupSections: ParsedTabGroupSection[] = [];
      for (const item of parsed) {
        if (item && typeof item === 'object') {
          const sec = parseSingleJsonGroupSection(
            item as Record<string, unknown>,
            cleanUrls
          );
          if (sec && sec.tabs.length > 0) {
            groupSections.push(sec);
          } else if (Array.isArray((item as Record<string, unknown>).children)) {
            extractSectionsFromChromeBookmarkTreeNode(
              item,
              groupSections,
              cleanUrls
            );
          }
        }
      }
      if (groupSections.length > 0) {
        const { tabs: allTabs, duplicateCount } =
          deduplicateParsedTabsWithStats(
            groupSections.flatMap((g) => g.tabs)
          );
        return {
          groupName: groupSections[0].groupName,
          color: groupSections[0].color,
          tabs: allTabs,
          isGroupPayload: true,
          isFolderPayload: true,
          isStructuredBookmark: true,
          duplicateInInputCount: duplicateCount,
          groups: groupSections,
        };
      }

      const tabs: ParsedTabItem[] = [];
      for (const item of parsed) {
        const rawCandidate =
          typeof item === 'string'
            ? item
            : typeof item?.url === 'string'
            ? item.url
            : null;
        if (!rawCandidate) continue;
        const resolved = resolveCandidateUrl(rawCandidate, cleanUrls, {
          structured: true,
        });
        if (resolved.kind === 'ok') {
          const trimmedTitle =
            typeof item?.title === 'string' && item.title.trim()
              ? item.title.trim()
              : undefined;
          tabs.push({
            ...resolved.item,
            title:
              trimmedTitle && !isUrlLikeLabel(trimmedTitle)
                ? trimmedTitle
                : undefined,
          });
        }
      }
      const { tabs: uniqueTabs, duplicateCount } =
        deduplicateParsedTabsWithStats(tabs);
      if (uniqueTabs.length > 0) {
        return {
          tabs: uniqueTabs,
          isGroupPayload: true,
          isFolderPayload: true,
          isStructuredBookmark: true,
          duplicateInInputCount: duplicateCount,
          groups: [{ tabs: uniqueTabs }],
        };
      }
      return null;
    }

    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;

      if (Array.isArray(obj.groups)) {
        const groupSections: ParsedTabGroupSection[] = [];
        for (const g of obj.groups) {
          if (g && typeof g === 'object') {
            const sec = parseSingleJsonGroupSection(
              g as Record<string, unknown>,
              cleanUrls
            );
            if (sec && sec.tabs.length > 0) {
              groupSections.push(sec);
            }
          }
        }
        if (groupSections.length > 0) {
          const { tabs: allTabs, duplicateCount } =
            deduplicateParsedTabsWithStats(
              groupSections.flatMap((g) => g.tabs)
            );
          return {
            groupName: groupSections[0].groupName,
            color: groupSections[0].color,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
            isStructuredBookmark: true,
            duplicateInInputCount: duplicateCount,
            groups: groupSections,
          };
        }
      }

      if (Array.isArray(obj.folders) && Array.isArray(obj.links)) {
        const backup = parseTabFlowBackupObject(obj);
        if (backup) {
          const tabsByFolderId = new Map<string, ParsedTabItem[]>();
          const ungroupedTabs: ParsedTabItem[] = [];
          for (const link of backup.links) {
            const tab: ParsedTabItem = {
              url: link.url,
              title: link.title,
            };
            if (link.folder_id) {
              const list = tabsByFolderId.get(link.folder_id) ?? [];
              list.push(tab);
              tabsByFolderId.set(link.folder_id, list);
            } else {
              ungroupedTabs.push(tab);
            }
          }

          const sortedFolders = backup.folders
            .slice()
            .sort((a, b) => a.order_index - b.order_index);

          const backupSections: ParsedTabGroupSection[] = [];
          for (const folder of sortedFolders) {
            const sectionTabs = deduplicateParsedTabs(
              tabsByFolderId.get(folder.id) ?? []
            );
            if (sectionTabs.length === 0) continue;
            backupSections.push({
              groupName: folder.name,
              color: folder.color,
              tabs: sectionTabs,
            });
          }
          const uniqueUngrouped = deduplicateParsedTabs(ungroupedTabs);
          if (uniqueUngrouped.length > 0) {
            backupSections.push({ tabs: uniqueUngrouped });
          }

          const allTabs = deduplicateParsedTabs(
            backupSections.flatMap((g) => g.tabs)
          );
          return {
            groupName: backupSections[0]?.groupName ?? sortedFolders[0]?.name,
            color: backupSections[0]?.color ?? sortedFolders[0]?.color,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
            isStructuredBookmark: true,
            groups: backupSections,
            backup,
          };
        }
      }

      if (obj.roots && typeof obj.roots === 'object') {
        const treeSections: ParsedTabGroupSection[] = [];
        for (const rootVal of Object.values(
          obj.roots as Record<string, unknown>
        )) {
          extractSectionsFromChromeBookmarkTreeNode(
            rootVal,
            treeSections,
            cleanUrls
          );
        }
        if (treeSections.length > 0) {
          const { tabs: allTabs, duplicateCount } =
            deduplicateParsedTabsWithStats(
              treeSections.flatMap((g) => g.tabs)
            );
          return {
            groupName: treeSections[0].groupName,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
            isStructuredBookmark: true,
            duplicateInInputCount: duplicateCount,
            groups: treeSections,
          };
        }
      }

      if (Array.isArray(obj.children)) {
        const treeSections: ParsedTabGroupSection[] = [];
        extractSectionsFromChromeBookmarkTreeNode(obj, treeSections, cleanUrls);
        if (treeSections.length > 0) {
          const { tabs: allTabs, duplicateCount } =
            deduplicateParsedTabsWithStats(
              treeSections.flatMap((g) => g.tabs)
            );
          return {
            groupName: treeSections[0].groupName,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
            isStructuredBookmark: true,
            duplicateInInputCount: duplicateCount,
            groups: treeSections,
          };
        }
      }

      const singleSection = parseSingleJsonGroupSection(obj, cleanUrls);
      if (singleSection) {
        return {
          groupName: singleSection.groupName,
          color: singleSection.color,
          tabs: singleSection.tabs,
          isGroupPayload: true,
          isFolderPayload: true,
          isStructuredBookmark: true,
          groups: [singleSection],
        };
      }
    }
  } catch {
    // Not a JSON payload
  }
  return null;
}

const HTML_ANCHOR_HREF_REGEX = /<a\b[^<>]{0,2048}href=/i;
// Single-pass tag matcher: excluding '<' keeps scanning O(N) while allowing long base64 bookmark ICON attrs.
const HTML_BOOKMARK_TAG_REGEX = /<(\/?)(h[1-4]|dl|a)\b([^<>]{0,65536})>/gi;
const MAX_HTML_TAG_INNER_LEN = 16384;

function extractHttpHrefFromAttrs(attrs: string): string | null {
  // Match double-quoted, single-quoted, or unquoted href separately so apostrophes inside "..." stay intact.
  const match = attrs.match(
    /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i
  );
  const rawHref = match?.[1] ?? match?.[2] ?? match?.[3];
  if (!rawHref) return null;
  const decoded = decodeHtmlEntities(rawHref).trim();
  return /^https?:\/\//i.test(decoded) ? decoded : null;
}

function parseHtmlBookmarkOrAnchors(
  html: string,
  cleanUrls = true
): {
  groupName?: string;
  color?: TabGroupColor;
  tabs: ParsedTabItem[];
  hasFolderHeading: boolean;
  isBookmarkStructure: boolean;
  duplicateInInputCount: number;
  skippedTruncatedCount: number;
  groups: ParsedTabGroupSection[];
} {
  const groupAttrMatch = html.match(/data-tabflow-group-name=(?:"([^"]+)"|'([^']+)')/i);
  const colorAttrMatch = html.match(/data-tabflow-group-color=(?:"([^"]+)"|'([^']+)')/i);

  const rawGroupAttr = groupAttrMatch?.[1] ?? groupAttrMatch?.[2];
  const groupAttrName = rawGroupAttr
    ? decodeHtmlEntities(rawGroupAttr).trim()
    : undefined;

  const rawColorAttr = colorAttrMatch?.[1] ?? colorAttrMatch?.[2];
  const defaultColor = rawColorAttr
    ? mapChromeColorToTabGroupColor(rawColorAttr)
    : undefined;

  const dlOpenMatch = /<dl\b[^<>]{0,2048}>/i.exec(html);
  const hasDlWithDt =
    dlOpenMatch !== null &&
    /<dt\b/i.test(html.slice(dlOpenMatch.index + dlOpenMatch[0].length));
  const isNetscapeBookmarkMarkup =
    /NETSCAPE-Bookmark-file/i.test(html) ||
    hasDlWithDt ||
    /<h3\b[^<>]{0,2048}add_date=/i.test(html) ||
    /<a\b[^<>]{0,2048}add_date=/i.test(html);

  interface MutableFolderSection {
    id: string;
    parentId: string | null;
    depth: number;
    groupName?: string;
    color?: TabGroupColor;
    tabs: ParsedTabItem[];
  }

  const sections: MutableFolderSection[] = [];
  const sectionById = new Map<string, MutableFolderSection>();
  let nextSectionSeq = 0;
  let skippedTruncatedCount = 0;

  const createSection = (
    name?: string,
    color?: TabGroupColor,
    parentId: string | null = null,
    depth = 1
  ): MutableFolderSection => {
    const id = `sec-${++nextSectionSeq}`;
    const sec: MutableFolderSection = {
      id,
      parentId,
      depth,
      groupName: name || undefined,
      color,
      tabs: [],
    };
    sections.push(sec);
    sectionById.set(id, sec);
    return sec;
  };

  const folderStack: Array<{
    sectionId: string;
    name?: string;
    depth: number;
    viaDl: boolean;
    isRootWrapper?: boolean;
  }> = [];

  let firstHeadingName: string | undefined;
  let pendingHeading: string | undefined;

  const extractTagsFromAnchorAttrs = (attrs: string): string[] => {
    const tagsMatch = attrs.match(/\btags\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawTags = tagsMatch?.[1] ?? tagsMatch?.[2];
    if (!rawTags) return [];
    const decoded = decodeHtmlEntities(rawTags);
    return sanitizeLinkTags(decoded.split(','));
  };

  const extractFollowingDdDescription = (afterAnchorCloseIdx: number): string | undefined => {
    const windowSlice = html.slice(afterAnchorCloseIdx, afterAnchorCloseIdx + 1200);
    const ddMatch = windowSlice.match(/^\s*<dd\b[^<>]{0,256}>([^\r\n<]{1,1000})/i);
    if (!ddMatch?.[1]) return undefined;
    const cleaned = decodeHtmlEntities(ddMatch[1]).trim();
    if (!cleaned) return undefined;
    return truncateUtf8(cleaned, MAX_LINK_DESCRIPTION_LENGTH).trim() || undefined;
  };

  const resolveParentForChildFolder = (): { parentId: string | null; depth: number } => {
    // Walk stack from top down to find the nearest real (non-wrapper) parent folder.
    for (let i = folderStack.length - 1; i >= 0; i--) {
      const entry = folderStack[i];
      if (entry.isRootWrapper || !entry.name) continue;
      const parentSec = sectionById.get(entry.sectionId);
      if (!parentSec) continue;
      if (parentSec.depth < MAX_FOLDER_DEPTH) {
        return { parentId: parentSec.id, depth: parentSec.depth + 1 };
      }
      // Clamp deeper folders under the depth-(MAX-1) parent so hierarchy stays <= MAX_FOLDER_DEPTH.
      return { parentId: parentSec.parentId, depth: MAX_FOLDER_DEPTH };
    }
    return { parentId: null, depth: 1 };
  };

  const pushAnchorTab = (
    attrs: string,
    anchorInner: string,
    afterCloseIdx: number
  ): boolean => {
    const anchorHref = extractHttpHrefFromAttrs(attrs);
    if (!anchorHref) return false;
    const resolved = resolveCandidateUrl(anchorHref, cleanUrls, {
      structured: true,
    });
    if (resolved.kind === 'truncated') {
      skippedTruncatedCount += 1;
      return false;
    }
    if (resolved.kind !== 'ok') return false;
    const rawTitle = decodeHtmlEntities(
      (anchorInner ?? '').replace(/<[^<>]+>/g, '')
    ).trim();

    if (pendingHeading !== undefined) {
      const { parentId, depth } = resolveParentForChildFolder();
      const sec = createSection(pendingHeading, defaultColor, parentId, depth);
      if (
        folderStack.length > 0 &&
        !folderStack[folderStack.length - 1].viaDl
      ) {
        folderStack[folderStack.length - 1] = {
          sectionId: sec.id,
          name: pendingHeading,
          depth,
          viaDl: false,
        };
      } else {
        folderStack.push({
          sectionId: sec.id,
          name: pendingHeading,
          depth,
          viaDl: false,
        });
      }
      pendingHeading = undefined;
    }

    if (folderStack.length === 0) {
      const fallbackName = groupAttrName || firstHeadingName;
      const sec = createSection(fallbackName, defaultColor, null, 1);
      folderStack.push({
        sectionId: sec.id,
        name: fallbackName,
        depth: 1,
        viaDl: false,
      });
    }

    const activeFolder = folderStack[folderStack.length - 1];
    const targetSection = sectionById.get(activeFolder.sectionId);
    if (targetSection) {
      const usableTitle = isUsableAnchorTitle(rawTitle, resolved.item.url)
        ? rawTitle
        : undefined;
      const anchorTags = extractTagsFromAnchorAttrs(attrs);
      const ddDesc = isNetscapeBookmarkMarkup
        ? extractFollowingDdDescription(afterCloseIdx)
        : undefined;
      targetSection.tabs.push({
        ...resolved.item,
        title: usableTitle,
        ...(anchorTags.length > 0 ? { tags: anchorTags } : {}),
        ...(ddDesc ? { description: ddDesc } : {}),
      });
      return true;
    }
    return false;
  };

  HTML_BOOKMARK_TAG_REGEX.lastIndex = 0;
  let openHeading: {
    tag: string;
    contentStart: number;
    foundNestedLink: boolean;
  } | null = null;
  let openAnchor: { attrs: string; contentStart: number } | null = null;

  let match: RegExpExecArray | null;
  while ((match = HTML_BOOKMARK_TAG_REGEX.exec(html)) !== null) {
    const isClose = match[1] === '/';
    const tag = match[2].toLowerCase();
    const attrs = match[3];
    const tagStart = match.index;
    const tagEnd = tagStart + match[0].length;

    if (tag === 'dl') {
      openAnchor = null;
      openHeading = null;
      if (!isClose) {
        if (pendingHeading !== undefined) {
          const isWrapper =
            folderStack.length <= 1 &&
            BOOKMARK_ROOT_CONTAINERS.has(pendingHeading.toLowerCase());
          const { parentId, depth } = isWrapper
            ? { parentId: null, depth: 0 }
            : resolveParentForChildFolder();
          const sec = createSection(
            pendingHeading,
            defaultColor,
            parentId,
            Math.max(1, depth)
          );
          folderStack.push({
            sectionId: sec.id,
            name: pendingHeading,
            depth: Math.max(1, depth),
            viaDl: true,
            isRootWrapper: isWrapper,
          });
          pendingHeading = undefined;
        } else {
          const top = folderStack[folderStack.length - 1];
          if (top) {
            folderStack.push({ ...top, viaDl: true });
          } else {
            const sec = createSection(groupAttrName, defaultColor, null, 1);
            folderStack.push({
              sectionId: sec.id,
              name: groupAttrName,
              depth: 1,
              viaDl: true,
              isRootWrapper: !groupAttrName,
            });
          }
        }
      } else {
        while (
          folderStack.length > 0 &&
          !folderStack[folderStack.length - 1].viaDl
        ) {
          folderStack.pop();
        }
        if (
          folderStack.length > 0 &&
          folderStack[folderStack.length - 1].viaDl
        ) {
          folderStack.pop();
        }
        pendingHeading = undefined;
      }
      continue;
    }

    if (tag === 'a') {
      if (!isClose) {
        openAnchor = { attrs, contentStart: tagEnd };
      } else if (openAnchor) {
        const anchorInner = html.slice(
          openAnchor.contentStart,
          Math.min(tagStart, openAnchor.contentStart + MAX_HTML_TAG_INNER_LEN)
        );
        const pushed = pushAnchorTab(openAnchor.attrs, anchorInner, tagEnd);
        if (pushed && openHeading) {
          openHeading.foundNestedLink = true;
        }
        openAnchor = null;
      }
      continue;
    }

    // h1-h4
    if (!isClose) {
      // Ignore headings wrapped inside an active <a>...<h3>Title</h3>...</a> card link.
      if (
        openAnchor &&
        tagStart - openAnchor.contentStart <= MAX_HTML_TAG_INNER_LEN
      ) {
        continue;
      }
      openAnchor = null;
      openHeading = { tag, contentStart: tagEnd, foundNestedLink: false };
    } else if (openHeading && openHeading.tag === tag) {
      openAnchor = null;
      if (!openHeading.foundNestedLink) {
        const headingInner = html.slice(
          openHeading.contentStart,
          Math.min(tagStart, openHeading.contentStart + MAX_HTML_TAG_INNER_LEN)
        );
        const cleanedHeading = decodeHtmlEntities(
          headingInner.replace(/<[^<>]+>/g, '')
        ).trim();
        if (cleanedHeading) {
          if (!firstHeadingName) {
            firstHeadingName = cleanedHeading;
          }
          pendingHeading = cleanedHeading;
        }
      }
      openHeading = null;
    }
  }

  const rawAllTabs = sections.flatMap((sec) => sec.tabs);
  const { tabs: dedupedAllRaw, duplicateCount: duplicateInInputCount } =
    deduplicateParsedTabsWithStats(rawAllTabs);

  // Retain sections that either hold tabs OR serve as an ancestor to a section holding tabs.
  const keptSectionIds = new Set<string>();
  for (const sec of sections) {
    if (sec.tabs.length > 0) {
      let cursor: MutableFolderSection | undefined = sec;
      const visited = new Set<string>();
      while (cursor && !visited.has(cursor.id)) {
        visited.add(cursor.id);
        keptSectionIds.add(cursor.id);
        cursor = cursor.parentId ? sectionById.get(cursor.parentId) : undefined;
      }
    }
  }

  const normalizedSections: ParsedTabGroupSection[] = sections
    .filter((sec) => keptSectionIds.has(sec.id))
    .map((sec) => ({
      tempId: sec.id,
      parentTempId:
        sec.parentId && keptSectionIds.has(sec.parentId) ? sec.parentId : null,
      groupName: sec.groupName,
      color: sec.color,
      tabs: deduplicateParsedTabs(sec.tabs),
    }));

  const primaryGroupName =
    groupAttrName ||
    normalizedSections.find((s) => Boolean(s.groupName))?.groupName ||
    firstHeadingName ||
    undefined;

  const hasFolderHeading = Boolean(
    groupAttrName || firstHeadingName || normalizedSections.length > 1
  );
  const isBookmarkStructure = hasFolderHeading || isNetscapeBookmarkMarkup;

  return {
    groupName: primaryGroupName,
    color: defaultColor,
    tabs: dedupedAllRaw,
    hasFolderHeading,
    isBookmarkStructure,
    duplicateInInputCount,
    skippedTruncatedCount,
    groups:
      normalizedSections.length > 0
        ? normalizedSections
        : primaryGroupName
        ? [{ groupName: primaryGroupName, color: defaultColor, tabs: dedupedAllRaw }]
        : [],
  };
}

function parseMozUrlPayload(
  mozUrlRaw: string,
  cleanUrls = true
): ParsedTabItem[] {
  if (!mozUrlRaw || !mozUrlRaw.trim()) return [];
  const lines = mozUrlRaw.split(/\r?\n/);
  const items: ParsedTabItem[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const rawUrl = (lines[i] ?? '').trim();
    const rawTitle = (lines[i + 1] ?? '').trim();
    const resolved = resolveCandidateUrl(rawUrl, cleanUrls, {
      structured: true,
    });
    if (resolved.kind === 'ok') {
      items.push({
        ...resolved.item,
        title: isUsableAnchorTitle(rawTitle, resolved.item.url)
          ? rawTitle
          : undefined,
      });
    }
  }
  return deduplicateParsedTabs(items);
}

function extractUrlsFromText(
  text: string,
  cleanUrls = true
): {
  tabs: ParsedTabItem[];
  duplicateCount: number;
  skippedTruncatedCount: number;
} {
  const tabs: ParsedTabItem[] = [];
  let skippedTruncatedCount = 0;
  // Matches `[label](url)` and `[label](<url>)`, supporting escaped brackets in labels and balanced parens in URLs.
  const mdLinkRegex =
    /\[((?:\\.|[^\\[\]])+)\]\(<?(https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)>?\)/gi;

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#') && !/https?:\/\//i.test(line)) continue;

    // Support Windows .url shortcut line: URL=https://...
    const iniUrlMatch = line.match(/^URL\s*=\s*(https?:\/\/\S+)/i);
    if (iniUrlMatch) {
      const resolved = resolveCandidateUrl(iniUrlMatch[1], cleanUrls);
      if (resolved.kind === 'ok') {
        tabs.push(resolved.item);
        continue;
      }
      if (resolved.kind === 'truncated') {
        skippedTruncatedCount += 1;
        continue;
      }
    }

    // Support OneTab export format: `https://example.com/page | Page Title`
    // Skip when RHS is URL-like so `https://a.com | https://b.com` preserves both URLs.
    const oneTabMatch = line.match(/^(https?:\/\/[^\s|]+)\s*\|\s*(.+)$/);
    if (oneTabMatch) {
      const candidateTitle = oneTabMatch[2].trim();
      const rhsLooksLikeUrl =
        /^https?:\/\//i.test(candidateTitle) || isUrlLikeLabel(candidateTitle);
      if (!rhsLooksLikeUrl) {
        const resolved = resolveCandidateUrl(oneTabMatch[1], cleanUrls);
        if (resolved.kind === 'ok') {
          tabs.push({
            ...resolved.item,
            title: isUsableAnchorTitle(candidateTitle, resolved.item.url)
              ? candidateTitle
              : undefined,
          });
          continue;
        }
        if (resolved.kind === 'truncated') {
          skippedTruncatedCount += 1;
          continue;
        }
      }
    }

    // Consume Markdown links first so truncated display URLs inside `[...]` are never re-extracted.
    let mdCount = 0;
    const remainingAfterMd = line.replace(
      mdLinkRegex,
      (full, titlePart: string, urlPart: string) => {
        const resolved = resolveCandidateUrl(urlPart, cleanUrls);
        if (resolved.kind === 'truncated') {
          skippedTruncatedCount += 1;
          mdCount += 1;
          return ' ';
        }
        if (resolved.kind !== 'ok') return full;
        mdCount += 1;
        const trimmedLabel = (titlePart ?? '')
          .replace(/\\([\\[\]])/g, '$1')
          .trim();
        tabs.push({
          ...resolved.item,
          title: isUsableAnchorTitle(trimmedLabel, resolved.item.url)
            ? trimmedLabel
            : undefined,
        });
        return ' ';
      }
    );

    const urlMatches = remainingAfterMd.match(/https?:\/\/[^\s<>"']+/gi);
    if (urlMatches) {
      for (const rawUrl of urlMatches) {
        const resolved = resolveCandidateUrl(rawUrl, cleanUrls);
        if (resolved.kind === 'truncated') {
          skippedTruncatedCount += 1;
          continue;
        }
        if (resolved.kind !== 'ok') continue;
        tabs.push({
          ...resolved.item,
          title: undefined,
        });
      }
      continue;
    }

    if (mdCount > 0) {
      continue;
    }

    // Support scheme-less single domain/URL lines (including localhost:3000 and domain?q=1).
    const schemeLessResolved = resolveCandidateUrl(line, cleanUrls);
    if (schemeLessResolved.kind === 'ok') {
      tabs.push({
        ...schemeLessResolved.item,
        title: undefined,
      });
    } else if (schemeLessResolved.kind === 'truncated') {
      skippedTruncatedCount += 1;
    }
  }

  const { tabs: uniqueTabs, duplicateCount } =
    deduplicateParsedTabsWithStats(tabs);
  return {
    tabs: uniqueTabs,
    duplicateCount,
    skippedTruncatedCount,
  };
}

export function parseTabGroupFromTextOrHtml(
  rawText: string,
  rawHtml?: string,
  customGroupJson?: string,
  uriList?: string,
  directUrl?: string,
  mozUrl?: string,
  options?: ParseTabGroupOptions
): ParsedTabGroupDrop {
  const cleanUrls = options?.cleanUrls ?? true;

  if (customGroupJson) {
    const parsedCustom = tryParseJsonGroupPayload(customGroupJson, cleanUrls);
    if (
      parsedCustom &&
      (parsedCustom.tabs.length > 0 ||
        (parsedCustom.backup?.folders.length ?? 0) > 0)
    ) {
      return parsedCustom;
    }
  }

  if (rawText) {
    const parsedJson = tryParseJsonGroupPayload(rawText, cleanUrls);
    if (
      parsedJson &&
      (parsedJson.tabs.length > 0 ||
        (parsedJson.backup?.folders.length ?? 0) > 0)
    ) {
      return parsedJson;
    }
  }

  const htmlResult = rawHtml
    ? parseHtmlBookmarkOrAnchors(rawHtml, cleanUrls)
    : null;

  // Deduplicate across MIME types since browsers populate multiple text/URL fields per dragged tab.
  const isRawTextHtml = Boolean(rawText && HTML_ANCHOR_HREF_REGEX.test(rawText));
  const mozTabs = mozUrl ? parseMozUrlPayload(mozUrl, cleanUrls) : [];
  const textExtract = extractUrlsFromText(
    [uriList || '', isRawTextHtml ? '' : rawText || '', directUrl || '']
      .filter(Boolean)
      .join('\n'),
    cleanUrls
  );

  if (htmlResult && htmlResult.tabs.length > 0) {
    const htmlKeys = new Set(
      htmlResult.tabs
        .map((t) => normalizeLinkUrlKey(t.url) || t.url.trim().toLowerCase())
        .filter(Boolean)
    );
    const extraTextTabs = deduplicateParsedTabs([
      ...mozTabs,
      ...textExtract.tabs,
    ]).filter((tab) => {
      const key =
        normalizeLinkUrlKey(tab.url) || tab.url.trim().toLowerCase();
      return Boolean(key) && !htmlKeys.has(key);
    });
    const merged = [...htmlResult.tabs, ...extraTextTabs];
    const isFolder =
      htmlResult.isBookmarkStructure ||
      htmlResult.hasFolderHeading ||
      htmlResult.groups.length > 1 ||
      merged.length > 1;

    const groups: ParsedTabGroupSection[] =
      htmlResult.groups.length > 1
        ? extraTextTabs.length > 0
          ? [...htmlResult.groups, { tabs: extraTextTabs }]
          : htmlResult.groups
        : [
            {
              groupName: htmlResult.groupName,
              color: htmlResult.color,
              tabs: merged,
            },
          ];

    return {
      groupName: htmlResult.groupName,
      color: htmlResult.color,
      tabs: merged,
      isGroupPayload: isFolder,
      isFolderPayload: isFolder,
      isStructuredBookmark: htmlResult.isBookmarkStructure,
      duplicateInInputCount: htmlResult.duplicateInInputCount,
      skippedTruncatedCount: htmlResult.skippedTruncatedCount,
      groups,
    };
  }

  // Fallback for HTML bookmark markup pasted into plain text or read from a file.
  if (rawText && HTML_ANCHOR_HREF_REGEX.test(rawText)) {
    const pastedHtmlResult = parseHtmlBookmarkOrAnchors(rawText, cleanUrls);
    if (pastedHtmlResult.tabs.length > 0) {
      const isFolder =
        pastedHtmlResult.isBookmarkStructure ||
        pastedHtmlResult.hasFolderHeading ||
        pastedHtmlResult.groups.length > 1 ||
        pastedHtmlResult.tabs.length > 1;
      return {
        groupName: pastedHtmlResult.groupName,
        color: pastedHtmlResult.color,
        tabs: pastedHtmlResult.tabs,
        isGroupPayload: isFolder,
        isFolderPayload: isFolder,
        isStructuredBookmark: pastedHtmlResult.isBookmarkStructure,
        duplicateInInputCount: pastedHtmlResult.duplicateInInputCount,
        skippedTruncatedCount: pastedHtmlResult.skippedTruncatedCount,
        groups: pastedHtmlResult.groups,
      };
    }
  }

  const combinedTextTabs =
    mozTabs.length > 0
      ? deduplicateParsedTabs([...mozTabs, ...textExtract.tabs])
      : textExtract.tabs;

  // Check if rawText is a single plain-text folder name without URLs (e.g. when a browser passes only the folder title)
  const trimmedPlain = (rawText || '').trim();
  const nonUrlFolderName =
    combinedTextTabs.length === 0 &&
    textExtract.skippedTruncatedCount === 0 &&
    trimmedPlain.length > 0 &&
    trimmedPlain.length <= 100 &&
    !/\r?\n/.test(trimmedPlain)
      ? trimmedPlain
      : htmlResult?.groupName;

  const isMultiTabText = combinedTextTabs.length > 1;
  return {
    groupName: nonUrlFolderName,
    tabs: combinedTextTabs,
    isGroupPayload: isMultiTabText,
    isFolderPayload: isMultiTabText || Boolean(nonUrlFolderName),
    isStructuredBookmark: mozTabs.length > 0,
    duplicateInInputCount: textExtract.duplicateCount,
    skippedTruncatedCount: textExtract.skippedTruncatedCount,
    groups:
      combinedTextTabs.length > 0
        ? [{ groupName: nonUrlFolderName, tabs: combinedTextTabs }]
        : [],
  };
}

export function parseTabGroupFromDataTransfer(
  dataTransfer: DataTransfer
): ParsedTabGroupDrop {
  const customGroupJson = dataTransfer.getData('application/x-tabflow-tabgroup');
  const rawHtml = dataTransfer.getData('text/html');
  const uriList = dataTransfer.getData('text/uri-list');
  const directUrl = dataTransfer.getData('URL');
  const rawText = dataTransfer.getData('text/plain');
  const mozUrl = dataTransfer.getData('text/x-moz-url');

  // Also check any additional custom string MIME types exposed by the browser
  const extraTexts: string[] = [];
  for (const mimeType of Array.from(dataTransfer.types ?? [])) {
    if (
      mimeType === 'application/x-tabflow-tabgroup' ||
      mimeType === 'text/html' ||
      mimeType === 'text/uri-list' ||
      mimeType === 'URL' ||
      mimeType === 'text/plain' ||
      mimeType === 'text/x-moz-url' ||
      mimeType === 'Files' ||
      mimeType.startsWith('application/x-tabflow-')
    ) {
      continue;
    }
    try {
      const val = dataTransfer.getData(mimeType);
      if (val && val.trim()) {
        extraTexts.push(val);
      }
    } catch {
      // Ignore inaccessible MIME types
    }
  }

  const combinedRawText = [rawText, ...extraTexts].filter(Boolean).join('\n');

  return parseTabGroupFromTextOrHtml(
    combinedRawText,
    rawHtml,
    customGroupJson,
    uriList,
    directUrl,
    mozUrl
  );
}

export function parseShortcutFileContent(
  content: string,
  fileName: string
): ParsedTabItem | null {
  const cleanTitle = fileName
    .replace(/\.(url|webloc|desktop)$/i, '')
    .trim();

  // Windows .url Internet Shortcut
  const iniMatch = content.match(/^URL\s*=\s*(https?:\/\/[^\r\n]+)/im);
  if (iniMatch) {
    const valid = normalizeCandidateUrl(iniMatch[1]);
    if (valid) {
      return {
        url: valid,
        title: cleanTitle || undefined,
      };
    }
  }

  // macOS .webloc XML plist (decode XML/HTML entities such as &amp; in query strings)
  const plistMatch = content.match(
    /<key>\s*URL\s*<\/key>\s*<string>\s*(https?:\/\/[^<\s]+)\s*<\/string>/i
  );
  if (plistMatch) {
    const valid = normalizeCandidateUrl(decodeHtmlEntities(plistMatch[1]));
    if (valid) {
      return {
        url: valid,
        title: cleanTitle || undefined,
      };
    }
  }

  // Fallback: first http(s) URL in the file
  const anyUrlMatch = content.match(/https?:\/\/[^\s<>"'\x00-\x1f]+/i);
  if (anyUrlMatch) {
    const valid = normalizeCandidateUrl(decodeHtmlEntities(anyUrlMatch[0]));
    if (valid) {
      return {
        url: valid,
        title: cleanTitle || undefined,
      };
    }
  }

  return null;
}

async function processSingleDroppedFile(
  file: File,
  parentFolderName: string | undefined,
  fileSections: ParsedTabGroupSection[],
  directShortcutTabs: ParsedTabItem[],
  detectedBackups: ParsedTabFlowBackup[]
): Promise<void> {
  try {
    if (file.size > MAX_DROP_FILE_BYTES) return;
    const isShortcutFile = /\.(url|webloc|desktop)$/i.test(file.name);
    const isSupportedBookmarkFile =
      isShortcutFile ||
      /\.(html?|json|txt|md)$/i.test(file.name) ||
      /^bookmarks$/i.test(file.name) ||
      file.type.includes('html') ||
      file.type.includes('json') ||
      file.type.startsWith('text/') ||
      (file.type === '' && file.size > 0);

    if (!isSupportedBookmarkFile) return;

    const content = await file.text();
    if (!content || !content.trim()) return;

    if (isShortcutFile) {
      const shortcutTab = parseShortcutFileContent(content, file.name);
      if (shortcutTab) {
        directShortcutTabs.push(shortcutTab);
      }
      return;
    }

    const isHtmlFile = isHtmlBookmarkFile(file, content);

    const parsedFile = parseTabGroupFromTextOrHtml(
      content,
      isHtmlFile ? content : undefined
    );

    if (parsedFile.backup) {
      detectedBackups.push(parsedFile.backup);
    }

    if (parsedFile.tabs.length === 0) return;

    const cleanFileName = file.name
      .replace(/\.(html?|json|txt|md)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    const fallbackSectionName = parentFolderName || cleanFileName || undefined;

    if (parsedFile.groups && parsedFile.groups.length > 0) {
      const filePrefix = `f${fileSections.length}-`;
      for (const sec of parsedFile.groups) {
        const hasChildren =
          Boolean(sec.tempId) &&
          parsedFile.groups.some((other) => other.parentTempId === sec.tempId);
        if (sec.tabs.length === 0 && !hasChildren) continue;
        fileSections.push({
          ...(sec.tempId ? { tempId: `${filePrefix}${sec.tempId}` } : {}),
          ...(sec.parentTempId
            ? { parentTempId: `${filePrefix}${sec.parentTempId}` }
            : {}),
          groupName:
            sec.groupName ||
            (parsedFile.groups.length === 1 ? fallbackSectionName : undefined),
          color: sec.color,
          tabs: sec.tabs,
        });
      }
    } else {
      fileSections.push({
        groupName: parsedFile.groupName || fallbackSectionName,
        color: parsedFile.color,
        tabs: parsedFile.tabs,
      });
    }
  } catch {
    // Ignore unreadable or directory pseudo-file
  }
}

async function readWebkitEntryRecursively(
  entry: FileSystemEntry,
  parentFolderName: string | undefined,
  fileSections: ParsedTabGroupSection[],
  detectedBackups: ParsedTabFlowBackup[]
): Promise<void> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File | null>((resolve) => {
      fileEntry.file(
        (f) => resolve(f),
        () => resolve(null)
      );
    });
    if (!file) return;
    const directShortcuts: ParsedTabItem[] = [];
    await processSingleDroppedFile(
      file,
      parentFolderName,
      fileSections,
      directShortcuts,
      detectedBackups
    );
    if (directShortcuts.length > 0) {
      fileSections.push({
        groupName: parentFolderName,
        tabs: deduplicateParsedTabs(directShortcuts),
      });
    }
    return;
  }

  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const children: FileSystemEntry[] = [];

    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries || []),
          () => resolve([])
        );
      });
      if (batch.length === 0) break;
      children.push(...batch);
    }

    const directShortcuts: ParsedTabItem[] = [];
    const subDirs: FileSystemEntry[] = [];

    for (const child of children) {
      if (child.isDirectory) {
        subDirs.push(child);
      } else if (child.isFile) {
        const fileEntry = child as FileSystemFileEntry;
        const file = await new Promise<File | null>((resolve) => {
          fileEntry.file(
            (f) => resolve(f),
            () => resolve(null)
          );
        });
        if (file) {
          await processSingleDroppedFile(
            file,
            dirEntry.name,
            fileSections,
            directShortcuts,
            detectedBackups
          );
        }
      }
    }

    if (directShortcuts.length > 0) {
      fileSections.push({
        groupName: dirEntry.name || parentFolderName,
        tabs: deduplicateParsedTabs(directShortcuts),
      });
    }

    for (const subDir of subDirs) {
      await readWebkitEntryRecursively(
        subDir,
        dirEntry.name,
        fileSections,
        detectedBackups
      );
    }
  }
}

export async function parseTabGroupFromDataTransferAsync(
  dataTransfer: DataTransfer
): Promise<ParsedTabGroupDrop> {
  // Read DataTransfer strings, entries, and files synchronously before any await (browsers clear them after the event turn).
  const syncParsed = parseTabGroupFromDataTransfer(dataTransfer);

  const webkitEntries: FileSystemEntry[] = [];
  if (dataTransfer.items) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (
        item &&
        item.kind === 'file' &&
        typeof item.webkitGetAsEntry === 'function'
      ) {
        try {
          const entry = item.webkitGetAsEntry();
          if (entry) {
            webkitEntries.push(entry);
          }
        } catch {
          // Ignore entry extraction errors
        }
      }
    }
  }

  const rawFiles = Array.from(dataTransfer.files ?? []);

  if (webkitEntries.length === 0 && rawFiles.length === 0) {
    return syncParsed;
  }

  const fileSections: ParsedTabGroupSection[] = [];
  const detectedBackups: ParsedTabFlowBackup[] = [];

  if (webkitEntries.length > 0) {
    for (const entry of webkitEntries) {
      await readWebkitEntryRecursively(
        entry,
        undefined,
        fileSections,
        detectedBackups
      );
    }
  } else {
    const directShortcuts: ParsedTabItem[] = [];
    for (const file of rawFiles) {
      await processSingleDroppedFile(
        file,
        undefined,
        fileSections,
        directShortcuts,
        detectedBackups
      );
    }
    if (directShortcuts.length > 0) {
      fileSections.push({
        tabs: deduplicateParsedTabs(directShortcuts),
      });
    }
  }

  const singleBackup =
    detectedBackups.length === 1 &&
    (rawFiles.length <= 1 && webkitEntries.length <= 1)
      ? detectedBackups[0]
      : undefined;

  if (fileSections.length === 0 && !singleBackup) {
    return syncParsed;
  }

  const allTabs = deduplicateParsedTabs(
    fileSections.flatMap((sec) => sec.tabs)
  );

  return {
    groupName: fileSections[0]?.groupName ?? singleBackup?.folders[0]?.name,
    color: fileSections[0]?.color ?? singleBackup?.folders[0]?.color,
    tabs: allTabs,
    isGroupPayload: true,
    isFolderPayload: true,
    groups: fileSections,
    ...(singleBackup ? { backup: singleBackup } : {}),
  };
}

export function inferDefaultGroupName(
  parsed: ParsedTabGroupDrop,
  fallbackLabel: string
): string {
  if (parsed.groupName && parsed.groupName.trim()) {
    const safeName = sanitizeFolderNameInput(
      parsed.groupName,
      MAX_FOLDER_NAME_BYTES
    );
    if (safeName) return safeName;
  }

  if (parsed.tabs.length > 0) {
    const hostnames = parsed.tabs
      .map((item) => {
        try {
          return new URL(item.url).hostname.replace(/^www\./i, '');
        } catch {
          return '';
        }
      })
      .filter(Boolean);

    if (hostnames.length > 0) {
      const uniqueHosts = Array.from(new Set(hostnames));
      if (uniqueHosts.length === 1) {
        const host = uniqueHosts[0];
        const brandPart = host.split('.')[0] || host;
        const capitalized =
          brandPart.charAt(0).toUpperCase() + brandPart.slice(1);
        return parsed.tabs.length > 1
          ? `${capitalized} (${parsed.tabs.length})`
          : capitalized;
      }
    }
  }

  return fallbackLabel;
}

export function isHtmlBookmarkFile(file: File, content: string): boolean {
  return (
    /\.html?$/i.test(file.name) ||
    file.type.includes('html') ||
    HTML_ANCHOR_HREF_REGEX.test(content)
  );
}

export async function readBookmarkFileText(
  file: File
): Promise<{ text: string; isHtml: boolean } | null> {
  if (file.size > MAX_DROP_FILE_BYTES) return null;
  try {
    const text = await file.text();
    if (!text || !text.trim()) return null;
    return { text, isHtml: isHtmlBookmarkFile(file, text) };
  } catch {
    return null;
  }
}

export async function createFoldersFromParsedDrop(options: {
  parsed: ParsedTabGroupDrop;
  defaultGroupName: string;
  customGroupName?: string;
  fallbackColor?: TabGroupColor;
  preserveRawUrl?: boolean;
  getFolderCount: () => number;
  createFolderWithLinks: (input: {
    name: string;
    color?: TabGroupColor;
    parentId?: string | null;
    tabs: ParsedTabItem[];
    focusInlineRename?: boolean;
    preserveRawUrl?: boolean;
  }) => Promise<unknown>;
  importWorkspaceBackup?: (backup: ParsedTabFlowBackup) => Promise<unknown>;
  onFirstEmptyCandidate?: (
    firstSection: ParsedTabGroupSection,
    resolvedName: string
  ) => Promise<void>;
}): Promise<boolean> {
  const {
    parsed,
    defaultGroupName,
    customGroupName = '',
    fallbackColor,
    preserveRawUrl,
    getFolderCount,
    createFolderWithLinks,
    importWorkspaceBackup,
    onFirstEmptyCandidate,
  } = options;
  const trimmedCustom = customGroupName.trim();

  // Restore full folder hierarchy (parent_id, empty folders) and saved metadata for TabFlow JSON backups.
  if (!trimmedCustom && parsed.backup && importWorkspaceBackup) {
    const result = await importWorkspaceBackup(parsed.backup);
    return Boolean(result);
  }

  const allGroups =
    !trimmedCustom && parsed.groups && parsed.groups.length > 1
      ? parsed.groups
      : [];
  const hasHierarchy = allGroups.some((g) => Boolean(g.parentTempId));

  // Batch-create multi-folder bookmark trees via importWorkspaceBackup so 3-level nesting,
  // intermediate parent folders, tags, and descriptions persist in one atomic cloud batch.
  if (allGroups.length > 1 && importWorkspaceBackup && (!onFirstEmptyCandidate || hasHierarchy)) {
    const baseFolderCount = getFolderCount();
    const idByTempId = new Map<string, string>();
    const folders: ParsedBackupFolder[] = [];
    const links: ParsedBackupLink[] = [];

    allGroups.forEach((sec, idx) => {
      const syntheticId = sec.tempId || `imp-sec-${idx}`;
      idByTempId.set(syntheticId, syntheticId);
      const sectionDrop: ParsedTabGroupDrop = {
        groupName: sec.groupName,
        color: sec.color,
        tabs: sec.tabs,
        isGroupPayload: true,
        isFolderPayload: true,
      };
      const resolvedName = inferDefaultGroupName(
        sectionDrop,
        `${defaultGroupName} ${idx + 1}`
      );
      folders.push({
        id: syntheticId,
        name: resolvedName,
        parent_id:
          sec.parentTempId && idByTempId.has(sec.parentTempId)
            ? sec.parentTempId
            : null,
        order_index: (idx + 1) * 1024,
        color: sec.color ?? pickNextTabGroupColor(baseFolderCount + idx),
        collapsed: false,
      });
      sec.tabs.forEach((tab, tabIdx) => {
        links.push({
          folder_id: syntheticId,
          url: preserveRawUrl && tab.originalUrl ? tab.originalUrl : tab.url,
          title: tab.title,
          description: tab.description,
          tags: tab.tags,
          status: LinkStatus.UNREAD,
          order_index: (tabIdx + 1) * 1024,
        });
      });
    });

    if (folders.length > 0 && links.length > 0) {
      const result = await importWorkspaceBackup({ folders, links });
      return Boolean(result);
    }
  }

  const sections = allGroups.filter(
    (g) =>
      g.tabs.length > 0 ||
      (Boolean(g.tempId) &&
        allGroups.some((other) => other.parentTempId === g.tempId))
  );

  if (sections.length > 1) {
    let anyCreated = false;
    const createdIdByTempId = new Map<string, string>();
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      const sectionDrop: ParsedTabGroupDrop = {
        groupName: section.groupName,
        color: section.color,
        tabs: section.tabs,
        isGroupPayload: true,
        isFolderPayload: true,
      };
      const resolvedName = inferDefaultGroupName(
        sectionDrop,
        `${defaultGroupName} ${i + 1}`
      );
      if (i === 0 && onFirstEmptyCandidate && !section.parentTempId) {
        await onFirstEmptyCandidate(section, resolvedName);
        anyCreated = true;
        continue;
      }
      const color = section.color ?? pickNextTabGroupColor(getFolderCount());
      const resolvedParentId =
        section.parentTempId && createdIdByTempId.has(section.parentTempId)
          ? createdIdByTempId.get(section.parentTempId)!
          : null;
      const created = await createFolderWithLinks({
        name: resolvedName,
        color,
        parentId: resolvedParentId,
        tabs: section.tabs,
        focusInlineRename: i === sections.length - 1,
        preserveRawUrl,
      });
      if (created) {
        anyCreated = true;
        if (
          section.tempId &&
          typeof created === 'object' &&
          'id' in created &&
          typeof (created as { id?: unknown }).id === 'string'
        ) {
          createdIdByTempId.set(section.tempId, (created as { id: string }).id);
        }
      }
    }
    return anyCreated;
  }

  if (parsed.tabs.length === 0) return false;
  const effectiveName =
    sanitizeFolderNameInput(trimmedCustom, MAX_FOLDER_NAME_BYTES) ||
    inferDefaultGroupName(parsed, defaultGroupName);
  const effectiveColor =
    parsed.color ?? fallbackColor ?? pickNextTabGroupColor(getFolderCount());
  const created = await createFolderWithLinks({
    name: effectiveName,
    color: effectiveColor,
    tabs: parsed.tabs,
    focusInlineRename: !trimmedCustom,
    preserveRawUrl,
  });
  return Boolean(created);
}

export async function moveLinkToNewDefaultGroup(options: {
  linkId: string;
  defaultGroupName: string;
  folderCount: number;
  createFolder: (
    name: string,
    parentId: string | null,
    color?: TabGroupColor
  ) => Promise<{ id: string } | null>;
  reorderLink: (
    linkId: string,
    targetFolderId: string | null,
    targetLinkId?: string | null,
    position?: 'before' | 'after'
  ) => Promise<void>;
  onCreatedGroup: (groupId: string) => void;
}): Promise<void> {
  const nextColor = pickNextTabGroupColor(options.folderCount);
  const created = await options.createFolder(
    options.defaultGroupName,
    null,
    nextColor
  );
  if (created) {
    await options.reorderLink(options.linkId, created.id, null, 'after');
    options.onCreatedGroup(created.id);
  }
}

export async function readClipboardTextAndHtml(): Promise<{
  text: string;
  html?: string;
} | null> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return null;
  }
  if (typeof navigator.clipboard.read === 'function') {
    try {
      const items = await navigator.clipboard.read();
      const textParts: string[] = [];
      const htmlParts: string[] = [];
      for (const item of items) {
        if (item.types.includes('text/html')) {
          const blob = await item.getType('text/html');
          const html = await blob.text();
          if (html.trim()) htmlParts.push(html);
        }
        if (item.types.includes('text/plain')) {
          const blob = await item.getType('text/plain');
          const txt = await blob.text();
          if (txt.trim()) textParts.push(txt);
        }
      }
      if (textParts.length > 0 || htmlParts.length > 0) {
        const text = textParts.join('\n').trim();
        const html = htmlParts.join('\n').trim() || undefined;
        return { text: text || html || '', html };
      }
    } catch {
      // Fall back to readText() when clipboard.read() is unsupported or blocked.
    }
  }
  if (typeof navigator.clipboard.readText === 'function') {
    const clipText = await navigator.clipboard.readText();
    const trimmed = clipText?.trim() ?? '';
    if (!trimmed) return { text: '' };
    const isHtml = HTML_ANCHOR_HREF_REGEX.test(trimmed);
    return { text: trimmed, html: isHtml ? trimmed : undefined };
  }
  return null;
}



