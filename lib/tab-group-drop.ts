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
  if (!chromeColor) return undefined;
  const key = chromeColor.trim().toLowerCase();
  return CHROME_COLOR_MAP[key];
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
      // Check if array of group objects [{ groupName, tabs: [...] }, ...]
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

      // Otherwise treat as array of URL strings or { url, title } tab objects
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

      // Support { groups: [...] } multi-group payload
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

      // Support Chrome native Bookmarks JSON tree ({ roots: { bookmark_bar: ... } } or { children: [...] })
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
  // Check for custom data-tabflow-group attributes on container or anchor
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
      const validUrl = normalizeCandidateUrl(anchorHref);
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

function extractUrlsFromText(text: string): ParsedTabItem[] {
  const tabs: ParsedTabItem[] = [];

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Support Markdown format: [Title](https://example.com) or "Title - https://example.com"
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

        // If line had text before the URL (e.g. "YouTube - https://youtube.com/..."), use as title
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
            !titleCandidate.startsWith('http')
              ? titleCandidate
              : undefined,
        });
      }
      continue;
    }

    // Support scheme-less single domain/URL lines (e.g. "youtube.com/watch?v=..." or "github.com/facebook/react")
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
  directUrl?: string
): ParsedTabGroupDrop {
  // 1. Check dedicated custom MIME JSON payload
  if (customGroupJson) {
    const parsedCustom = tryParseJsonGroupPayload(customGroupJson);
    if (parsedCustom && parsedCustom.tabs.length > 0) {
      return parsedCustom;
    }
  }

  // 2. Check if rawText is JSON payload from extension or clipboard
  if (rawText) {
    const parsedJson = tryParseJsonGroupPayload(rawText);
    if (parsedJson && parsedJson.tabs.length > 0) {
      return parsedJson;
    }
  }

  // 3. Check HTML payload (Chrome Bookmark folder drag, multi-anchor selection, or extension drag card)
  const htmlResult = rawHtml ? parseHtmlBookmarkOrAnchors(rawHtml) : null;

  // 4. Extract URLs from uri-list and plain text (deduplicated across MIME types)
  const textTabs = extractUrlsFromText(
    [uriList || '', rawText || '', directUrl || ''].filter(Boolean).join('\n')
  );

  if (htmlResult && htmlResult.tabs.length > 0) {
    const merged = deduplicateParsedTabs([...htmlResult.tabs, ...textTabs]);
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

  const isMultiTabText = textTabs.length > 1;
  return {
    tabs: textTabs,
    isGroupPayload: isMultiTabText,
    isFolderPayload: isMultiTabText,
    groups: textTabs.length > 0 ? [{ tabs: textTabs }] : [],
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

  return parseTabGroupFromTextOrHtml(
    rawText,
    rawHtml,
    customGroupJson,
    uriList,
    directUrl
  );
}

export async function parseTabGroupFromDataTransferAsync(
  dataTransfer: DataTransfer
): Promise<ParsedTabGroupDrop> {
  // Read synchronous DataTransfer payloads and File list immediately before awaiting
  const syncParsed = parseTabGroupFromDataTransfer(dataTransfer);
  const droppedFiles = Array.from(dataTransfer.files ?? []).filter(
    (file) =>
      /\.(html?|json|txt|md)$/i.test(file.name) ||
      file.type.includes('html') ||
      file.type.includes('json') ||
      file.type.startsWith('text/')
  );

  if (droppedFiles.length === 0) {
    return syncParsed;
  }

  const fileSections: ParsedTabGroupSection[] = [];
  for (const file of droppedFiles) {
    try {
      const content = await file.text();
      if (!content || !content.trim()) continue;
      const isHtmlFile =
        /\.html?$/i.test(file.name) ||
        file.type.includes('html') ||
        /<a\b[^>]*href=/i.test(content);

      const parsedFile = parseTabGroupFromTextOrHtml(
        content,
        isHtmlFile ? content : undefined
      );

      if (parsedFile.tabs.length === 0) continue;

      const cleanFileName = file.name
        .replace(/\.(html?|json|txt|md)$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();

      if (parsedFile.groups && parsedFile.groups.length > 0) {
        for (const sec of parsedFile.groups) {
          if (sec.tabs.length === 0) continue;
          fileSections.push({
            groupName:
              sec.groupName ||
              (parsedFile.groups.length === 1 && cleanFileName
                ? cleanFileName
                : undefined),
            color: sec.color,
            tabs: sec.tabs,
          });
        }
      } else {
        fileSections.push({
          groupName: parsedFile.groupName || cleanFileName || undefined,
          color: parsedFile.color,
          tabs: parsedFile.tabs,
        });
      }
    } catch {
      // Ignore unreadable file and continue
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
