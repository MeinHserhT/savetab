import {
  Folder,
  LinkStatus,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_DOMAIN_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_TAG_LENGTH,
  MAX_VIDEO_DURATION_LENGTH,
  TabGroupColor,
} from './types';
import {
  MAX_FOLDER_NAME_BYTES,
  decodeHtmlEntities,
  isGoogleFaviconProxyUrl,
  isLinkStatus,
  normalizeLinkUrlKey,
  sanitizeFolderHierarchy,
  sanitizeFolderNameInput,
  toHttpUrlOrEmpty,
} from './kanban-rules';

export { isGoogleFaviconProxyUrl };

export interface ParsedTabItem {
  url: string;
  title?: string;
}

export interface ParsedTabGroupSection {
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
}

export interface ParsedBackupLink {
  id?: string;
  folder_id: string | null;
  url: string;
  domain?: string;
  title?: string;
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
  groups?: ParsedTabGroupSection[];
  backup?: ParsedTabFlowBackup;
}

function deduplicateParsedTabs(items: ParsedTabItem[]): ParsedTabItem[] {
  const byKey = new Map<string, ParsedTabItem>();
  for (const item of items) {
    const key = normalizeLinkUrlKey(item.url) || item.url.trim().toLowerCase();
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
    } else if (!existing.title && item.title) {
      byKey.set(key, { ...existing, title: item.title });
    }
  }
  return Array.from(byKey.values());
}

const CHROME_COLOR_MAP: Record<string, TabGroupColor> = {
  grey: 'zinc',
  gray: 'zinc',
  zinc: 'zinc',
  slate: 'slate',
  blue: 'blue',
  ocean: 'ocean',
  indigo: 'indigo',
  violet: 'violet',
  purple: 'purple',
  fuchsia: 'fuchsia',
  pink: 'pink',
  rose: 'rose',
  crimson: 'crimson',
  red: 'red',
  coral: 'coral',
  orange: 'orange',
  amber: 'amber',
  gold: 'gold',
  yellow: 'yellow',
  lime: 'lime',
  green: 'green',
  emerald: 'emerald',
  mint: 'mint',
  teal: 'teal',
  cyan: 'cyan',
  bronze: 'bronze',
};

export function mapChromeColorToTabGroupColor(
  chromeColor?: string | null
): TabGroupColor | undefined {
  if (typeof chromeColor !== 'string' || !chromeColor) return undefined;
  const key = chromeColor.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(CHROME_COLOR_MAP, key)
    ? CHROME_COLOR_MAP[key]
    : undefined;
}

// Alternates opposing/complementary colors across the color wheel so adjacent groups are maximally distinct
export const CONTRAST_COLOR_SEQUENCE: readonly TabGroupColor[] = [
  'blue',
  'orange',
  'emerald',
  'rose',
  'yellow',
  'violet',
  'cyan',
  'red',
  'lime',
  'fuchsia',
  'amber',
  'ocean',
  'mint',
  'crimson',
  'gold',
  'indigo',
  'coral',
  'teal',
  'purple',
  'green',
  'pink',
  'bronze',
  'slate',
  'zinc',
];

export function pickNextTabGroupColor(existingCount: number): TabGroupColor {
  return (
    CONTRAST_COLOR_SEQUENCE[
      Math.abs(existingCount) % CONTRAST_COLOR_SEQUENCE.length
    ] ?? 'blue'
  );
}

function stripUnbalancedTrailingParens(value: string): string {
  let result = value;
  while (result.endsWith(')')) {
    let opens = 0;
    let closes = 0;
    for (const ch of result) {
      if (ch === '(') opens += 1;
      else if (ch === ')') closes += 1;
    }
    if (closes > opens) {
      result = result.slice(0, -1).replace(/[>"',;]+$/, '');
    } else {
      break;
    }
  }
  return result;
}

function normalizeCandidateUrl(raw: string): string | null {
  const trimmed = stripUnbalancedTrailingParens(
    raw
      .trim()
      .replace(/^[<("']+/, '')
      .replace(/[>"',;]+$/, '')
  );
  if (!trimmed) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  if (hasScheme) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  // Reject opaque schemes like mailto:, javascript:, data:.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)/.test(trimmed) || /\s/.test(trimmed)) {
    return null;
  }

  // Accept scheme-less `host:port` (including localhost:3000) and dotted domains with optional / ? #.
  const isSchemeLessHostPort =
    /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*:\d{1,5}(?:[/?#].*)?$/.test(trimmed);
  const isSchemeLessDomain =
    /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:[/?#].*)?$/.test(trimmed);
  if (isSchemeLessHostPort || isSchemeLessDomain) {
    try {
      const withHttps = new URL(`https://${trimmed}`);
      return withHttps.toString();
    } catch {
      return null;
    }
  }
  return null;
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
        ? Math.max(0, Math.min(10000, Math.round(rec.order_index)))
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
  }));

  const links: ParsedBackupLink[] = [];
  const seenLinkUrlKeys = new Set<string>();
  obj.links.forEach((rawLink, index) => {
    if (!rawLink || typeof rawLink !== 'object') return;
    const rec = rawLink as Record<string, unknown>;
    const candidateUrl =
      typeof rec.url === 'string' ? normalizeCandidateUrl(rec.url) : null;
    if (!candidateUrl) return;
    const urlKey = normalizeLinkUrlKey(candidateUrl) || candidateUrl.toLowerCase();
    if (seenLinkUrlKeys.has(urlKey)) return;
    seenLinkUrlKeys.add(urlKey);

    const folderId =
      typeof rec.folder_id === 'string' && validFolderIds.has(rec.folder_id.trim())
        ? rec.folder_id.trim()
        : null;
    const rawTags = Array.isArray(rec.tags) ? rec.tags : [];
    const tags = rawTags
      .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
      .map((t) => t.trim().slice(0, MAX_TAG_LENGTH))
      .slice(0, MAX_LINK_TAGS);
    const rawImage =
      typeof rec.image_url === 'string' ? toHttpUrlOrEmpty(rec.image_url) : '';
    const rawFavicon = typeof rec.favicon === 'string' ? rec.favicon.trim() : '';
    const favicon =
      rawFavicon && (/^\/\S*$/.test(rawFavicon) || toHttpUrlOrEmpty(rawFavicon))
        ? rawFavicon
        : undefined;
    const orderIndex =
      typeof rec.order_index === 'number' && Number.isFinite(rec.order_index)
        ? Math.max(0, Math.min(10000, Math.round(rec.order_index)))
        : index;
    const readingMinutes =
      typeof rec.reading_minutes === 'number' &&
      Number.isFinite(rec.reading_minutes)
        ? Math.max(0, Math.min(1000, Math.round(rec.reading_minutes)))
        : undefined;

    links.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : undefined,
      folder_id: folderId,
      url: candidateUrl,
      domain:
        typeof rec.domain === 'string' && rec.domain.trim()
          ? rec.domain.trim().slice(0, MAX_LINK_DOMAIN_LENGTH)
          : undefined,
      title:
        typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim().slice(0, MAX_LINK_TITLE_LENGTH)
          : undefined,
      description:
        typeof rec.description === 'string'
          ? rec.description.slice(0, MAX_LINK_DESCRIPTION_LENGTH)
          : undefined,
      image_url: rawImage || null,
      favicon,
      status: isLinkStatus(rec.status) ? rec.status : undefined,
      order_index: orderIndex,
      reading_minutes: readingMinutes,
      video_duration:
        typeof rec.video_duration === 'string' && rec.video_duration.trim()
          ? rec.video_duration.trim().slice(0, MAX_VIDEO_DURATION_LENGTH)
          : null,
      channel_name:
        typeof rec.channel_name === 'string' && rec.channel_name.trim()
          ? rec.channel_name.trim().slice(0, MAX_CHANNEL_NAME_LENGTH)
          : null,
      tags,
      scrape_status:
        rec.scrape_status === 'ok' ||
        rec.scrape_status === 'degraded' ||
        rec.scrape_status === 'manual'
          ? rec.scrape_status
          : undefined,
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

function extractSectionsFromChromeBookmarkTreeNode(
  node: unknown,
  sections: ParsedTabGroupSection[]
): void {
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;

  if (Array.isArray(obj.children)) {
    const directTabs: ParsedTabItem[] = [];
    for (const child of obj.children) {
      if (!child || typeof child !== 'object') continue;
      const c = child as Record<string, unknown>;
      if (typeof c.url === 'string') {
        const validUrl = normalizeCandidateUrl(c.url);
        if (validUrl) {
          const title =
            typeof c.name === 'string' && c.name.trim()
              ? c.name.trim()
              : typeof c.title === 'string' && c.title.trim()
              ? c.title.trim()
              : undefined;
          directTabs.push({ url: validUrl, title });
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

    if (uniqueDirect.length > 0) {
      sections.push({
        groupName: folderName,
        tabs: uniqueDirect,
      });
    }

    for (const child of obj.children) {
      if (
        child &&
        typeof child === 'object' &&
        Array.isArray((child as Record<string, unknown>).children)
      ) {
        extractSectionsFromChromeBookmarkTreeNode(child, sections);
      }
    }
  }
}

function parseSingleJsonGroupSection(
  obj: Record<string, unknown>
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
    const candidateUrl =
      typeof item === 'string'
        ? normalizeCandidateUrl(item)
        : typeof (item as Record<string, unknown>)?.url === 'string'
        ? normalizeCandidateUrl((item as Record<string, unknown>).url as string)
        : null;
    if (candidateUrl) {
      const rawTitle =
        typeof item === 'object' && item !== null
          ? (item as Record<string, unknown>).title ??
            (item as Record<string, unknown>).name
          : undefined;
      tabs.push({
        url: candidateUrl,
        title:
          typeof rawTitle === 'string' && rawTitle.trim()
            ? rawTitle.trim()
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

function tryParseJsonGroupPayload(raw: string): ParsedTabGroupDrop | null {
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
            item as Record<string, unknown>
          );
          if (sec && sec.tabs.length > 0) {
            groupSections.push(sec);
          } else if (Array.isArray((item as Record<string, unknown>).children)) {
            extractSectionsFromChromeBookmarkTreeNode(item, groupSections);
          }
        }
      }
      if (groupSections.length > 0) {
        const allTabs = deduplicateParsedTabs(
          groupSections.flatMap((g) => g.tabs)
        );
        return {
          groupName: groupSections[0].groupName,
          color: groupSections[0].color,
          tabs: allTabs,
          isGroupPayload: true,
          isFolderPayload: true,
          groups: groupSections,
        };
      }

      const tabs: ParsedTabItem[] = [];
      for (const item of parsed) {
        const candidateUrl =
          typeof item === 'string'
            ? normalizeCandidateUrl(item)
            : typeof item?.url === 'string'
            ? normalizeCandidateUrl(item.url)
            : null;
        if (candidateUrl) {
          tabs.push({
            url: candidateUrl,
            title:
              typeof item?.title === 'string' && item.title.trim()
                ? item.title.trim()
                : undefined,
          });
        }
      }
      const uniqueTabs = deduplicateParsedTabs(tabs);
      if (uniqueTabs.length > 0) {
        return {
          tabs: uniqueTabs,
          isGroupPayload: true,
          isFolderPayload: true,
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
              g as Record<string, unknown>
            );
            if (sec && sec.tabs.length > 0) {
              groupSections.push(sec);
            }
          }
        }
        if (groupSections.length > 0) {
          const allTabs = deduplicateParsedTabs(
            groupSections.flatMap((g) => g.tabs)
          );
          return {
            groupName: groupSections[0].groupName,
            color: groupSections[0].color,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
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
          extractSectionsFromChromeBookmarkTreeNode(rootVal, treeSections);
        }
        if (treeSections.length > 0) {
          const allTabs = deduplicateParsedTabs(
            treeSections.flatMap((g) => g.tabs)
          );
          return {
            groupName: treeSections[0].groupName,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
            groups: treeSections,
          };
        }
      }

      if (Array.isArray(obj.children)) {
        const treeSections: ParsedTabGroupSection[] = [];
        extractSectionsFromChromeBookmarkTreeNode(obj, treeSections);
        if (treeSections.length > 0) {
          const allTabs = deduplicateParsedTabs(
            treeSections.flatMap((g) => g.tabs)
          );
          return {
            groupName: treeSections[0].groupName,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
            groups: treeSections,
          };
        }
      }

      const singleSection = parseSingleJsonGroupSection(obj);
      if (singleSection) {
        return {
          groupName: singleSection.groupName,
          color: singleSection.color,
          tabs: singleSection.tabs,
          isGroupPayload: true,
          isFolderPayload: true,
          groups: [singleSection],
        };
      }
    }
  } catch {
    // Not a JSON payload
  }
  return null;
}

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

function parseHtmlBookmarkOrAnchors(html: string): {
  groupName?: string;
  color?: TabGroupColor;
  tabs: ParsedTabItem[];
  hasFolderHeading: boolean;
  isBookmarkStructure: boolean;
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

  const isNetscapeBookmarkMarkup =
    /NETSCAPE-Bookmark-file/i.test(html) ||
    /<dl\b[^>]*>[\s\S]*?<dt\b/i.test(html) ||
    /<h3\b[^>]*add_date=/i.test(html) ||
    /<a\b[^>]*add_date=/i.test(html);

  interface MutableFolderSection {
    id: string;
    groupName?: string;
    color?: TabGroupColor;
    tabs: ParsedTabItem[];
  }

  const sections: MutableFolderSection[] = [];
  const sectionById = new Map<string, MutableFolderSection>();
  let nextSectionSeq = 0;

  const createSection = (
    name?: string,
    color?: TabGroupColor
  ): MutableFolderSection => {
    const id = `sec-${++nextSectionSeq}`;
    const sec: MutableFolderSection = {
      id,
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
    viaDl: boolean;
  }> = [];

  let firstHeadingName: string | undefined;
  let pendingHeading: string | undefined;

  const pushAnchorTab = (attrs: string, anchorInner: string): boolean => {
    const anchorHref = extractHttpHrefFromAttrs(attrs);
    if (!anchorHref) return false;
    const validUrl = normalizeCandidateUrl(anchorHref);
    if (!validUrl) return false;
    const rawTitle = decodeHtmlEntities(
      (anchorInner ?? '').replace(/<[^>]+>/g, '')
    ).trim();

    if (pendingHeading !== undefined) {
      const sec = createSection(pendingHeading, defaultColor);
      if (
        folderStack.length > 0 &&
        !folderStack[folderStack.length - 1].viaDl
      ) {
        folderStack[folderStack.length - 1] = {
          sectionId: sec.id,
          name: pendingHeading,
          viaDl: false,
        };
      } else {
        folderStack.push({
          sectionId: sec.id,
          name: pendingHeading,
          viaDl: false,
        });
      }
      pendingHeading = undefined;
    }

    if (folderStack.length === 0) {
      const fallbackName = groupAttrName || firstHeadingName;
      const sec = createSection(fallbackName, defaultColor);
      folderStack.push({
        sectionId: sec.id,
        name: fallbackName,
        viaDl: false,
      });
    }

    const activeFolder = folderStack[folderStack.length - 1];
    const targetSection = sectionById.get(activeFolder.sectionId);
    if (targetSection) {
      targetSection.tabs.push({
        url: validUrl,
        title: rawTitle && rawTitle !== validUrl ? rawTitle : undefined,
      });
      return true;
    }
    return false;
  };

  const tokenRegex =
    /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>|(<dl\b[^>]*>)|(<\/dl>)|<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const nestedAnchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(html)) !== null) {
    const headingInner = match[1];
    const dlOpen = match[2];
    const dlClose = match[3];
    const anchorAttrs = match[4];
    const anchorInner = match[5];

    if (headingInner !== undefined) {
      // Extract <a href> links nested inside headings instead of turning linked headlines into folder names.
      let foundNestedLink = false;
      nestedAnchorRegex.lastIndex = 0;
      let nestedMatch: RegExpExecArray | null;
      while ((nestedMatch = nestedAnchorRegex.exec(headingInner)) !== null) {
        if (pushAnchorTab(nestedMatch[1], nestedMatch[2])) {
          foundNestedLink = true;
        }
      }
      if (foundNestedLink) {
        continue;
      }

      const cleanedHeading = decodeHtmlEntities(
        headingInner.replace(/<[^>]+>/g, '')
      ).trim();
      if (cleanedHeading) {
        if (!firstHeadingName) {
          firstHeadingName = cleanedHeading;
        }
        pendingHeading = cleanedHeading;
      }
      continue;
    }

    if (dlOpen !== undefined) {
      if (pendingHeading !== undefined) {
        const sec = createSection(pendingHeading, defaultColor);
        folderStack.push({
          sectionId: sec.id,
          name: pendingHeading,
          viaDl: true,
        });
        pendingHeading = undefined;
      } else {
        const top = folderStack[folderStack.length - 1];
        if (top) {
          folderStack.push({ ...top, viaDl: true });
        } else {
          const sec = createSection(groupAttrName, defaultColor);
          folderStack.push({
            sectionId: sec.id,
            name: groupAttrName,
            viaDl: true,
          });
        }
      }
      continue;
    }

    if (dlClose !== undefined) {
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
      continue;
    }

    if (anchorAttrs !== undefined) {
      pushAnchorTab(anchorAttrs, anchorInner ?? '');
    }
  }

  const normalizedSections: ParsedTabGroupSection[] = sections
    .map((sec) => ({
      groupName: sec.groupName,
      color: sec.color,
      tabs: deduplicateParsedTabs(sec.tabs),
    }))
    .filter((sec) => sec.tabs.length > 0);

  const allTabs = deduplicateParsedTabs(
    normalizedSections.flatMap((sec) => sec.tabs)
  );

  const primaryGroupName =
    groupAttrName ||
    normalizedSections.find((s) => Boolean(s.groupName))?.groupName ||
    firstHeadingName ||
    undefined;

  const hasFolderHeading = Boolean(
    groupAttrName || firstHeadingName || normalizedSections.length > 1
  );

  return {
    groupName: primaryGroupName,
    color: defaultColor,
    tabs: allTabs,
    hasFolderHeading,
    isBookmarkStructure: hasFolderHeading || isNetscapeBookmarkMarkup,
    groups:
      normalizedSections.length > 0
        ? normalizedSections
        : primaryGroupName
        ? [{ groupName: primaryGroupName, color: defaultColor, tabs: allTabs }]
        : [],
  };
}

function parseMozUrlPayload(mozUrlRaw: string): ParsedTabItem[] {
  if (!mozUrlRaw || !mozUrlRaw.trim()) return [];
  const lines = mozUrlRaw.split(/\r?\n/);
  const items: ParsedTabItem[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const rawUrl = (lines[i] ?? '').trim();
    const rawTitle = (lines[i + 1] ?? '').trim();
    const validUrl = normalizeCandidateUrl(rawUrl);
    if (validUrl) {
      items.push({
        url: validUrl,
        title: rawTitle && rawTitle !== validUrl ? rawTitle : undefined,
      });
    }
  }
  return deduplicateParsedTabs(items);
}

function extractUrlsFromText(text: string): ParsedTabItem[] {
  const tabs: ParsedTabItem[] = [];
  const mdLinkRegex =
    /\[([^\]]+)\]\((https?:\/\/(?:[^\s()]+|\([^\s()]*\))+)\)/gi;

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Support Windows .url shortcut line: URL=https://...
    const iniUrlMatch = line.match(/^URL\s*=\s*(https?:\/\/\S+)/i);
    if (iniUrlMatch) {
      const validUrl = normalizeCandidateUrl(iniUrlMatch[1]);
      if (validUrl) {
        tabs.push({ url: validUrl });
        continue;
      }
    }

    // Extract all Markdown links on the line (preserving balanced parens in URLs).
    let mdCount = 0;
    const remainingAfterMd = line.replace(
      mdLinkRegex,
      (full, titlePart: string, urlPart: string) => {
        const validUrl = normalizeCandidateUrl(urlPart);
        if (!validUrl) return full;
        mdCount += 1;
        tabs.push({
          url: validUrl,
          title: titlePart.trim() || undefined,
        });
        return ' ';
      }
    );

    const urlMatches = remainingAfterMd.match(/https?:\/\/[^\s<>"']+/gi);
    if (urlMatches) {
      const seenOnLine = new Set<string>();
      const singleUrlLine = mdCount === 0 && urlMatches.length === 1;
      for (const rawUrl of urlMatches) {
        const validUrl = normalizeCandidateUrl(rawUrl);
        if (!validUrl || seenOnLine.has(validUrl)) continue;
        seenOnLine.add(validUrl);

        let title: string | undefined;
        if (singleUrlLine) {
          const titleCandidate = remainingAfterMd
            .replace(rawUrl, '')
            .replace(/^[\s\-–—:|•*]+|[\s\-–—:|•*]+$/g, '')
            .trim();
          if (
            titleCandidate &&
            titleCandidate.length >= 2 &&
            titleCandidate.length <= 160 &&
            !/https?:\/\//i.test(titleCandidate) &&
            !/^<\/?[a-z]/i.test(titleCandidate)
          ) {
            title = titleCandidate;
          }
        }

        tabs.push({
          url: validUrl,
          title,
        });
      }
      continue;
    }

    if (mdCount > 0) {
      continue;
    }

    // Support scheme-less single domain/URL lines (including localhost:3000 and domain?q=1).
    const schemeLessUrl = normalizeCandidateUrl(line);
    if (schemeLessUrl) {
      tabs.push({
        url: schemeLessUrl,
      });
    }
  }

  return deduplicateParsedTabs(tabs);
}

export function parseTabGroupFromTextOrHtml(
  rawText: string,
  rawHtml?: string,
  customGroupJson?: string,
  uriList?: string,
  directUrl?: string,
  mozUrl?: string
): ParsedTabGroupDrop {
  if (customGroupJson) {
    const parsedCustom = tryParseJsonGroupPayload(customGroupJson);
    if (
      parsedCustom &&
      (parsedCustom.tabs.length > 0 ||
        (parsedCustom.backup?.folders.length ?? 0) > 0)
    ) {
      return parsedCustom;
    }
  }

  if (rawText) {
    const parsedJson = tryParseJsonGroupPayload(rawText);
    if (
      parsedJson &&
      (parsedJson.tabs.length > 0 ||
        (parsedJson.backup?.folders.length ?? 0) > 0)
    ) {
      return parsedJson;
    }
  }

  const htmlResult = rawHtml ? parseHtmlBookmarkOrAnchors(rawHtml) : null;

  // Deduplicate across MIME types since browsers populate multiple text/URL fields per dragged tab.
  const isRawTextHtml = Boolean(rawText && /<a\b[^>]*href=/i.test(rawText));
  const mozTabs = mozUrl ? parseMozUrlPayload(mozUrl) : [];
  const textTabs = extractUrlsFromText(
    [uriList || '', isRawTextHtml ? '' : rawText || '', directUrl || '']
      .filter(Boolean)
      .join('\n')
  );
  const combinedTextTabs = deduplicateParsedTabs([...mozTabs, ...textTabs]);

  if (htmlResult && htmlResult.tabs.length > 0) {
    const merged = deduplicateParsedTabs([
      ...htmlResult.tabs,
      ...combinedTextTabs,
    ]);
    const isFolder =
      htmlResult.isBookmarkStructure ||
      htmlResult.hasFolderHeading ||
      htmlResult.groups.length > 1 ||
      merged.length > 1;

    const groups: ParsedTabGroupSection[] =
      htmlResult.groups.length > 1
        ? htmlResult.groups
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
      groups,
    };
  }

  // Fallback for HTML bookmark markup pasted into plain text or read from a file.
  if (rawText && /<a\b[^>]*href=/i.test(rawText)) {
    const pastedHtmlResult = parseHtmlBookmarkOrAnchors(rawText);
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
        groups: pastedHtmlResult.groups,
      };
    }
  }

  // Check if rawText is a single plain-text folder name without URLs (e.g. when a browser passes only the folder title)
  const trimmedPlain = (rawText || '').trim();
  const nonUrlFolderName =
    combinedTextTabs.length === 0 &&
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
    const isShortcutFile = /\.(url|webloc|desktop)$/i.test(file.name);
    const isSupportedBookmarkFile =
      isShortcutFile ||
      /\.(html?|json|txt|md)$/i.test(file.name) ||
      /^bookmarks$/i.test(file.name) ||
      file.type.includes('html') ||
      file.type.includes('json') ||
      file.type.startsWith('text/') ||
      (file.type === '' && file.size > 0 && file.size <= 15 * 1024 * 1024);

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
      for (const sec of parsedFile.groups) {
        if (sec.tabs.length === 0) continue;
        fileSections.push({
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
    return parsed.groupName.trim().slice(0, 100);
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
    /<a\b[^>]*href=/i.test(content)
  );
}

export async function readBookmarkFileText(
  file: File
): Promise<{ text: string; isHtml: boolean } | null> {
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
  getFolderCount: () => number;
  createFolderWithLinks: (input: {
    name: string;
    color?: TabGroupColor;
    tabs: ParsedTabItem[];
    focusInlineRename?: boolean;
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

  const sections =
    !trimmedCustom && parsed.groups && parsed.groups.length > 1
      ? parsed.groups.filter((g) => g.tabs.length > 0)
      : [];

  if (sections.length > 1) {
    let anyCreated = false;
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
      if (i === 0 && onFirstEmptyCandidate) {
        await onFirstEmptyCandidate(section, resolvedName);
        anyCreated = true;
        continue;
      }
      const color = section.color ?? pickNextTabGroupColor(getFolderCount());
      const created = await createFolderWithLinks({
        name: resolvedName,
        color,
        tabs: section.tabs,
        focusInlineRename: i === sections.length - 1,
      });
      if (created) anyCreated = true;
    }
    return anyCreated;
  }

  if (parsed.tabs.length === 0) return false;
  const effectiveName =
    trimmedCustom.slice(0, 100) ||
    inferDefaultGroupName(parsed, defaultGroupName);
  const effectiveColor =
    parsed.color ?? fallbackColor ?? pickNextTabGroupColor(getFolderCount());
  const created = await createFolderWithLinks({
    name: effectiveName,
    color: effectiveColor,
    tabs: parsed.tabs,
    focusInlineRename: !trimmedCustom,
  });
  return Boolean(created);
}

export function findDraggedInternalLink<T extends { id: string }>(
  dataTransfer: DataTransfer,
  links: T[],
  fallbackDraggedLinkId?: string | null
): T | undefined {
  const internalLinkId =
    dataTransfer.getData('application/x-tabflow-link-id') ||
    fallbackDraggedLinkId ||
    '';
  const plainText = dataTransfer.getData('text/plain').trim();
  return links.find((l) => l.id === internalLinkId || l.id === plainText);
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

export function getPreferredScrollBehavior(): ScrollBehavior {
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return prefersReducedMotion ? 'auto' : 'smooth';
}

export function scrollContainerBy(
  el: HTMLElement | null,
  deltaX: number
): void {
  el?.scrollBy({ left: deltaX, behavior: getPreferredScrollBehavior() });
}

export const scrollContainerHorizontally = scrollContainerBy;

export function scrollToBoardColumn(
  folderId: string | null | undefined,
  cardId?: string | null
): void {
  if (typeof document === 'undefined' || !folderId) return;
  const behavior = getPreferredScrollBehavior();

  if (cardId) {
    const cardEl = document.getElementById(
      `tab-link-card-${cardId}`
    ) as HTMLElement | null;
    if (cardEl) {
      cardEl.scrollIntoView({
        behavior,
        block: 'center',
        inline: 'center',
      });
      cardEl.focus({ preventScroll: true });
      return;
    }
  }

  const colEl = document.getElementById(`tab-group-col-${folderId}`);
  colEl?.scrollIntoView({
    behavior,
    inline: 'center',
    block: 'nearest',
  });
}

export function resolveOriginFaviconUrl(
  url?: string | null,
  domain?: string | null
): string {
  const rawUrl = typeof url === 'string' ? url.trim() : '';
  if (rawUrl) {
    try {
      const parsed = new URL(
        /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawUrl)
          ? rawUrl
          : `https://${rawUrl}`
      );
      if (parsed.protocol === 'https:') {
        return `${parsed.origin}/favicon.ico`;
      }
      if (
        parsed.protocol === 'http:' &&
        parsed.hostname.includes('.') &&
        !parsed.port &&
        !/^\d+(?:\.\d+){3}$/.test(parsed.hostname)
      ) {
        return `https://${parsed.hostname}/favicon.ico`;
      }
    } catch {
      // Fall back to domain below.
    }
  }

  const rawDomain = typeof domain === 'string' ? domain.trim() : '';
  if (rawDomain) {
    const cleanHost = rawDomain
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .trim();
    if (
      cleanHost &&
      cleanHost.includes('.') &&
      !/\s/.test(cleanHost) &&
      !/^\d+(?:\.\d+){3}(?::\d+)?$/.test(cleanHost)
    ) {
      return `https://${cleanHost}/favicon.ico`;
    }
  }

  return '';
}

export function buildGoogleFaviconUrl(
  domain?: string | null,
  url?: string | null,
  size = 64
): string {
  let host = typeof domain === 'string' ? domain.trim() : '';
  if (!host && typeof url === 'string' && url.trim()) {
    try {
      host = new URL(url.trim()).hostname;
    } catch {
      host = '';
    }
  }
  if (!host) return '';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    host
  )}&sz=${size}`;
}

/**
 * Returns an ordered, deduplicated list of favicon URLs to try for a saved tab:
 * 1) Explicit non-proxy site favicon (if stored)
 * 2) Direct origin `/favicon.ico` (works for sites unindexed by Google's favicon cache)
 * 3) Google s2/favicons fallback (for sites whose icon lives at a non-root path)
 */
export function getFaviconCandidates(
  favicon?: string | null,
  domain?: string | null,
  url?: string | null
): string[] {
  const candidates: string[] = [];
  const pushUnique = (candidate: string) => {
    const trimmed = candidate.trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  const trimmedFavicon = typeof favicon === 'string' ? favicon.trim() : '';
  const isStoredGoogleProxy = isGoogleFaviconProxyUrl(trimmedFavicon);

  if (trimmedFavicon && !isStoredGoogleProxy) {
    pushUnique(trimmedFavicon);
  }

  const originFavicon = resolveOriginFaviconUrl(url, domain);
  if (originFavicon) {
    pushUnique(originFavicon);
  }

  const googleFallback = buildGoogleFaviconUrl(domain, url, 64);
  if (googleFallback) {
    pushUnique(googleFallback);
  } else if (isStoredGoogleProxy) {
    pushUnique(trimmedFavicon.replace(/([?&]sz=)\d+/i, '$164'));
  }

  return candidates;
}

export function formatFaviconUrl(
  favicon?: string | null,
  domain?: string | null
): string {
  const raw =
    favicon ||
    (domain
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
          domain
        )}&sz=24`
      : '');
  return raw.includes('google.com/s2/favicons')
    ? raw.replace(/([?&]sz=)\d+/i, '$124')
    : raw;
}


