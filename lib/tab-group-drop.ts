import { TabGroupColor } from './types';
import { decodeHtmlEntities, normalizeLinkUrlKey } from './kanban-rules';

export interface ParsedTabItem {
  url: string;
  title?: string;
}

export interface ParsedTabGroupSection {
  groupName?: string;
  color?: TabGroupColor;
  tabs: ParsedTabItem[];
}

export interface ParsedTabGroupDrop {
  groupName?: string;
  color?: TabGroupColor;
  tabs: ParsedTabItem[];
  isGroupPayload: boolean;
  isFolderPayload?: boolean;
  groups?: ParsedTabGroupSection[];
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

function normalizeCandidateUrl(raw: string): string | null {
  const trimmed = raw
    .trim()
    .replace(/^[<("']+/, '')
    .replace(/[>)"',;]+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    if (
      !/\s/.test(trimmed) &&
      /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(\/.*)?$/.test(trimmed)
    ) {
      try {
        const withHttps = new URL(`https://${trimmed}`);
        return withHttps.toString();
      } catch {
        return null;
      }
    }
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
        const folderMetaById = new Map<
          string,
          { name?: string; color?: TabGroupColor; order: number }
        >();
        obj.folders.forEach((rawFolder, index) => {
          if (!rawFolder || typeof rawFolder !== 'object') return;
          const rec = rawFolder as Record<string, unknown>;
          if (typeof rec.id !== 'string' || !rec.id.trim()) return;
          const name =
            typeof rec.name === 'string' && rec.name.trim()
              ? rec.name.trim()
              : undefined;
          const color =
            typeof rec.color === 'string'
              ? mapChromeColorToTabGroupColor(rec.color)
              : undefined;
          const order =
            typeof rec.order_index === 'number' && Number.isFinite(rec.order_index)
              ? rec.order_index
              : index;
          folderMetaById.set(rec.id, { name, color, order });
        });

        const tabsByFolderId = new Map<string, ParsedTabItem[]>();
        const ungroupedTabs: ParsedTabItem[] = [];
        for (const rawLink of obj.links) {
          if (!rawLink || typeof rawLink !== 'object') continue;
          const rec = rawLink as Record<string, unknown>;
          const candidateUrl =
            typeof rec.url === 'string' ? normalizeCandidateUrl(rec.url) : null;
          if (!candidateUrl) continue;
          const tab: ParsedTabItem = {
            url: candidateUrl,
            title:
              typeof rec.title === 'string' && rec.title.trim()
                ? rec.title.trim()
                : undefined,
          };
          const fid =
            typeof rec.folder_id === 'string' && folderMetaById.has(rec.folder_id)
              ? rec.folder_id
              : null;
          if (fid) {
            const list = tabsByFolderId.get(fid) ?? [];
            list.push(tab);
            tabsByFolderId.set(fid, list);
          } else {
            ungroupedTabs.push(tab);
          }
        }

        const orderedFolderIds = Array.from(folderMetaById.entries())
          .sort((a, b) => a[1].order - b[1].order)
          .map(([id]) => id);

        const backupSections: ParsedTabGroupSection[] = [];
        for (const fid of orderedFolderIds) {
          const sectionTabs = deduplicateParsedTabs(tabsByFolderId.get(fid) ?? []);
          if (sectionTabs.length === 0) continue;
          const meta = folderMetaById.get(fid)!;
          backupSections.push({
            groupName: meta.name,
            color: meta.color,
            tabs: sectionTabs,
          });
        }
        const uniqueUngrouped = deduplicateParsedTabs(ungroupedTabs);
        if (uniqueUngrouped.length > 0) {
          backupSections.push({ tabs: uniqueUngrouped });
        }

        if (backupSections.length > 0) {
          const allTabs = deduplicateParsedTabs(
            backupSections.flatMap((g) => g.tabs)
          );
          return {
            groupName: backupSections[0].groupName,
            color: backupSections[0].color,
            tabs: allTabs,
            isGroupPayload: true,
            isFolderPayload: true,
            groups: backupSections,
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

function parseHtmlBookmarkOrAnchors(html: string): {
  groupName?: string;
  color?: TabGroupColor;
  tabs: ParsedTabItem[];
  hasFolderHeading: boolean;
  isBookmarkStructure: boolean;
  groups: ParsedTabGroupSection[];
} {
  const groupAttrMatch = html.match(/data-tabflow-group-name=["']([^"']+)["']/i);
  const colorAttrMatch = html.match(/data-tabflow-group-color=["']([^"']+)["']/i);

  const groupAttrName = groupAttrMatch?.[1]
    ? decodeHtmlEntities(groupAttrMatch[1]).trim()
    : undefined;

  const defaultColor = colorAttrMatch?.[1]
    ? mapChromeColorToTabGroupColor(colorAttrMatch[1])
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

  const tokenRegex =
    /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>|(<dl\b[^>]*>)|(<\/dl>)|<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(html)) !== null) {
    const headingInner = match[1];
    const dlOpen = match[2];
    const dlClose = match[3];
    const anchorHref = match[4];
    const anchorInner = match[5];

    if (headingInner !== undefined) {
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

    if (anchorHref !== undefined) {
      const validUrl = normalizeCandidateUrl(decodeHtmlEntities(anchorHref));
      if (!validUrl) continue;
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
      }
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

    // Support Markdown format: [Title](https://example.com)
    const mdMatch = line.match(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/i);
    if (mdMatch) {
      const validUrl = normalizeCandidateUrl(mdMatch[2]);
      if (validUrl) {
        tabs.push({
          url: validUrl,
          title: mdMatch[1].trim() || undefined,
        });
        continue;
      }
    }

    const urlMatches = line.match(/https?:\/\/[^\s<>"']+/gi);
    if (urlMatches) {
      const seenOnLine = new Set<string>();
      for (const rawUrl of urlMatches) {
        const validUrl = normalizeCandidateUrl(rawUrl);
        if (!validUrl || seenOnLine.has(validUrl)) continue;
        seenOnLine.add(validUrl);

        const titleCandidate = line
          .replace(rawUrl, '')
          .replace(/^[\s\-–—:|•*]+|[\s\-–—:|•*]+$/g, '')
          .trim();

        tabs.push({
          url: validUrl,
          title:
            titleCandidate &&
            titleCandidate.length >= 2 &&
            titleCandidate.length <= 160 &&
            !titleCandidate.startsWith('http') &&
            !/^<\/?[a-z]/i.test(titleCandidate)
              ? titleCandidate
              : undefined,
        });
      }
      continue;
    }

    // Support scheme-less single domain/URL lines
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
  // 1. Check dedicated custom MIME JSON payload
  if (customGroupJson) {
    const parsedCustom = tryParseJsonGroupPayload(customGroupJson);
    if (parsedCustom && parsedCustom.tabs.length > 0) {
      return parsedCustom;
    }
  }

  // 2. Check if rawText is JSON payload from extension, Chrome Bookmarks JSON, or clipboard
  if (rawText) {
    const parsedJson = tryParseJsonGroupPayload(rawText);
    if (parsedJson && parsedJson.tabs.length > 0) {
      return parsedJson;
    }
  }

  // 3. Check HTML payload (Chrome Bookmark folder drag, multi-anchor selection, or extension drag card)
  const htmlResult = rawHtml ? parseHtmlBookmarkOrAnchors(rawHtml) : null;

  // 4. Extract URLs from moz-url, uri-list, and plain text (deduplicated across MIME types)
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

  // 5. Fallback if rawText itself contains HTML bookmark markup pasted into textarea or read from file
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

function parseShortcutFileContent(
  content: string,
  fileName: string
): ParsedTabItem | null {
  const cleanTitle = fileName
    .replace(/\.(url|webloc|desktop)$/i, '')
    .trim();

  // 1. Windows .url Internet Shortcut ([InternetShortcut] \n URL=https://...)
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

  // 2. macOS .webloc XML plist (<key>URL</key><string>https://...</string>)
  const plistMatch = content.match(
    /<key>\s*URL\s*<\/key>\s*<string>\s*(https?:\/\/[^<\s]+)\s*<\/string>/i
  );
  if (plistMatch) {
    const valid = normalizeCandidateUrl(plistMatch[1]);
    if (valid) {
      return {
        url: valid,
        title: cleanTitle || undefined,
      };
    }
  }

  // 3. Fallback first http/https URL inside the shortcut file
  const anyUrlMatch = content.match(/https?:\/\/[^\s<>"'\x00-\x1f]+/i);
  if (anyUrlMatch) {
    const valid = normalizeCandidateUrl(anyUrlMatch[0]);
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
  directShortcutTabs: ParsedTabItem[]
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
  fileSections: ParsedTabGroupSection[]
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
      directShortcuts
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
            directShortcuts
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
      await readWebkitEntryRecursively(subDir, dirEntry.name, fileSections);
    }
  }
}

export async function parseTabGroupFromDataTransferAsync(
  dataTransfer: DataTransfer
): Promise<ParsedTabGroupDrop> {
  // CRITICAL: Read synchronous DataTransfer strings, FileSystemEntries, and Files BEFORE any await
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

  if (webkitEntries.length > 0) {
    for (const entry of webkitEntries) {
      await readWebkitEntryRecursively(entry, undefined, fileSections);
    }
  } else {
    const directShortcuts: ParsedTabItem[] = [];
    for (const file of rawFiles) {
      await processSingleDroppedFile(
        file,
        undefined,
        fileSections,
        directShortcuts
      );
    }
    if (directShortcuts.length > 0) {
      fileSections.push({
        tabs: deduplicateParsedTabs(directShortcuts),
      });
    }
  }

  if (fileSections.length === 0) {
    return syncParsed;
  }

  const allTabs = deduplicateParsedTabs(
    fileSections.flatMap((sec) => sec.tabs)
  );

  return {
    groupName: fileSections[0].groupName,
    color: fileSections[0].color,
    tabs: allTabs,
    isGroupPayload: true,
    isFolderPayload: true,
    groups: fileSections,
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
    onFirstEmptyCandidate,
  } = options;
  const trimmedCustom = customGroupName.trim();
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

export function scrollToBoardColumn(
  folderId: string | null | undefined,
  cardId?: string | null
): void {
  if (typeof document === 'undefined' || !folderId) return;
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior: ScrollBehavior = prefersReducedMotion ? 'auto' : 'smooth';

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

