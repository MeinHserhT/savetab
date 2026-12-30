'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  AlertCircle,
  Check,
  Columns3,
  Copy,
  ExternalLink,
  FileCode2,
  FileJson2,
  FileText,
  Filter,
  FolderPlus,
  Globe,
  Hash,
  Image as ImageIcon,
  Keyboard,
  Languages,
  LayoutList,
  Loader2,
  Moon,
  Pin,
  Plus,
  PlusCircle,
  Search,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import type { BoardFacetFilter } from '@/components/kanban/BoardFilterBar';
import {
  toHttpUrlOrEmpty,
  validateUserUrlInput,
} from '@/lib/kanban-rules';
import { computeDuplicateHighlightMap } from '@/lib/duplicate-highlight';
import { cleanTrackingUrl } from '@/lib/url-cleaner';
import {
  type BoardStatusFilter,
  copyTextToClipboard,
  getFaviconCandidates,
  pickNextTabGroupColor,
  scrollToBoardColumn,
} from '@/lib/tab-ui-helpers';
import { isLinkBroken } from '@/lib/workspace-hygiene';
import { switchThemeInstant } from '@/lib/theme-dom';
import { LinkStatus } from '@/lib/types';
import {
  createWorkspaceSearchIndex,
  filterVisibleTags,
  normalizeSearchText,
  parseWorkspaceQuery,
  SearchFolderHit,
  SearchLinkHit,
  searchWorkspaceWithIndex,
} from '@/lib/workspace-search';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export interface ApplyBoardFilterPayload {
  status?: BoardStatusFilter;
  tags?: string[];
  facets?: Set<BoardFacetFilter>;
  folderId?: string | null;
}

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: (restoreFocus?: boolean) => void;
  onOpenBackgroundModal?: () => void;
  onOpenAddModal?: () => void;
  onOpenImportModal?: () => void;
  onOpenShortcutsModal?: () => void;
  onOpenHygieneStudio?: () => void;
  onFilterByTag?: (tag: string) => void;
  onApplyBoardFilter?: (filter: ApplyBoardFilterPayload) => void;
}

interface PaletteQuickAddItem {
  kind: 'quick-add';
  id: 'quick-add-url';
  url: string;
  displayUrl: string;
}

interface PaletteApplyFilterItem {
  kind: 'apply-filter';
  id: 'apply-filter-board';
  summary: string;
  payload: ApplyBoardFilterPayload;
}

interface PaletteTagItem {
  kind: 'tag';
  id: string;
  tag: string;
  count: number;
}

type PaletteActionId =
  | 'add-tab'
  | 'create-group'
  | 'import-tabs'
  | 'open-hygiene-studio'
  | 'toggle-view'
  | 'open-shortcuts'
  | 'customize-background'
  | 'toggle-theme'
  | 'toggle-density'
  | 'toggle-language'
  | 'toggle-auto-cjk'
  | 'export-bookmarks'
  | 'export-json'
  | 'export-markdown'
  | 'export-html';

interface PaletteActionItem {
  kind: 'action';
  id: PaletteActionId;
  label: string;
  description: string;
  keywords: string;
}

type PaletteItem =
  | PaletteQuickAddItem
  | PaletteApplyFilterItem
  | SearchFolderHit
  | SearchLinkHit
  | PaletteTagItem
  | PaletteActionItem;

const INITIAL_LINK_LIMIT = 50;
const LINK_LIMIT_STEP = 50;

function detectQuickAddUrl(
  rawQuery: string
): { url: string; displayUrl: string } | null {
  const trimmed = rawQuery.trim();
  if (!trimmed || trimmed.startsWith('#') || /\s/.test(trimmed)) {
    return null;
  }
  const hasExplicitScheme = /^https?:\/\//i.test(trimmed);
  if (!hasExplicitScheme && /^localhost$/i.test(trimmed)) {
    return null;
  }
  const cleaned = cleanTrackingUrl(trimmed).url;
  const check = validateUserUrlInput(cleaned);
  if (!check.ok) return null;
  const displaySource = check.url.replace(/^https?:\/\//i, '');
  return {
    url: check.url,
    displayUrl:
      displaySource.length > 72
        ? `${displaySource.slice(0, 69)}...`
        : displaySource,
  };
}

function getOptionId(item: PaletteItem): string {
  if (item.kind === 'quick-add') return 'command-palette-opt-quick-add';
  if (item.kind === 'apply-filter') return 'command-palette-opt-apply-filter';
  if (item.kind === 'folder') return `command-palette-opt-folder-${item.folder.id}`;
  if (item.kind === 'link') return `command-palette-opt-link-${item.link.id}`;
  if (item.kind === 'tag') return `command-palette-opt-tag-${encodeURIComponent(item.id)}`;
  return `command-palette-opt-action-${item.id}`;
}

export function CommandPalette(props: CommandPaletteProps) {
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(props.isOpen, 140);

  if (!shouldRender) return null;

  return (
    <CommandPaletteBody
      {...props}
      isClosing={isClosing}
      dataState={dataState}
      handleAnimationEnd={handleAnimationEnd}
    />
  );
}

interface CommandPaletteBodyProps extends CommandPaletteProps {
  isClosing: boolean;
  dataState: 'open' | 'closing';
  handleAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void;
}

function CommandPaletteBody({
  isOpen,
  isClosing,
  dataState,
  handleAnimationEnd,
  onClose,
  onOpenBackgroundModal,
  onOpenAddModal,
  onOpenImportModal,
  onOpenShortcutsModal,
  onOpenHygieneStudio,
  onFilterByTag,
  onApplyBoardFilter,
}: CommandPaletteBodyProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const isLoading = useLinkStore((s) => s.isLoading);
  const cardDensity = useLinkStore((s) => s.cardDensity);
  const setCardDensity = useLinkStore((s) => s.setCardDensity);
  const autoTranslateCjk = useLinkStore((s) => s.autoTranslateCjk);
  const setAutoTranslateCjk = useLinkStore((s) => s.setAutoTranslateCjk);
  const highlightLink = useLinkStore((s) => s.highlightLink);
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const updateLink = useLinkStore((s) => s.updateLink);
  const createFolder = useLinkStore((s) => s.createFolder);
  const addLink = useLinkStore((s) => s.addLink);
  const ensureArchivedLinksLoaded = useLinkStore(
    (s) => s.ensureArchivedLinksLoaded
  );
  const viewMode = usePreferencesStore((s) => s.viewMode);
  const toggleViewMode = usePreferencesStore((s) => s.toggleViewMode);
  const { mode, setMode } = useThemeStore();
  const { lang, t, setLanguage } = useLanguageStore();
  const groupStyles = getTabGroupStyles(mode);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [visibleLinkLimit, setVisibleLinkLimit] = useState(INITIAL_LINK_LIMIT);
  const [copiedUrlNotice, setCopiedUrlNotice] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [faviconStages, setFaviconStages] = useState<Record<string, number>>({});

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const keyboardNavRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  const isExportingRef = useRef(false);
  const copyNoticeTimerRef = useRef<number | null>(null);

  const clearCopyNoticeTimer = useCallback(() => {
    if (
      copyNoticeTimerRef.current !== null &&
      typeof window !== 'undefined'
    ) {
      window.clearTimeout(copyNoticeTimerRef.current);
      copyNoticeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      isOpenRef.current = false;
      clearCopyNoticeTimer();
    };
  }, [clearCopyNoticeTimer]);

  const closeAndRestoreFocus = useCallback(() => {
    onClose(true);
  }, [onClose]);

  const closeWithoutRestore = useCallback(() => {
    onClose(false);
  }, [onClose]);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen) return;
    clearCopyNoticeTimer();
    setQuery('');
    setActiveIndex(0);
    setVisibleLinkLimit(INITIAL_LINK_LIMIT);
    setCopiedUrlNotice(false);
    setNowMs(Date.now());
    void ensureArchivedLinksLoaded();
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, ensureArchivedLinksLoaded, clearCopyNoticeTimer]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: closeAndRestoreFocus,
  });

  const hasWorkspaceData = links.length > 0 || folders.length > 0;
  const trimmedQuery = query.trim();
  const isTagQuery = trimmedQuery.startsWith('#') && !/\s/.test(trimmedQuery);

  const parsedQuery = useMemo(() => parseWorkspaceQuery(query), [query]);

  const duplicateMap = useMemo(
    () =>
      computeDuplicateHighlightMap(
        links,
        folders,
        t.commandPalette.ungroupedLabel
      ),
    [links, folders, t.commandPalette.ungroupedLabel]
  );

  const searchIndex = useMemo(
    () => createWorkspaceSearchIndex(links, folders),
    [links, folders]
  );

  const searchResult = useMemo(
    () =>
      searchWorkspaceWithIndex(searchIndex, query, {
        maxLinks: visibleLinkLimit,
        maxFolders: 8,
        colorLabels: t.board.colors,
        nowMs,
      }),
    [searchIndex, query, visibleLinkLimit, t.board.colors, nowMs]
  );

  const applyFilterItem = useMemo<PaletteApplyFilterItem | null>(() => {
    if (!onApplyBoardFilter || !parsedQuery.hasOperators) return null;
    const facets = new Set<BoardFacetFilter>();
    const parts: string[] = [];
    let status: BoardStatusFilter | undefined;
    let tags: string[] | undefined;
    let folderId: string | null | undefined;

    if (parsedQuery.status) {
      status = parsedQuery.status;
      parts.push(`is:${parsedQuery.status}`);
    }
    if (parsedQuery.pinned) {
      facets.add('pinned');
      parts.push('is:pinned');
    }
    if (parsedQuery.staleDays === 30) {
      facets.add('stale30');
      parts.push('is:stale');
    } else if (parsedQuery.staleDays === 90) {
      facets.add('stale90');
      parts.push('is:stale90');
    }
    if (parsedQuery.broken) {
      facets.add('broken');
      parts.push('is:broken');
    }
    if (parsedQuery.duplicate) {
      facets.add('duplicates');
      parts.push('is:dup');
    }
    if (parsedQuery.rawTags.length > 0) {
      tags = [...parsedQuery.rawTags];
      for (const rawTag of parsedQuery.rawTags) {
        parts.push(`#${rawTag}`);
      }
    }
    if (parsedQuery.folders.length > 0) {
      const needle = parsedQuery.folders[0];
      const matched =
        folders.find((f) => normalizeSearchText(f.name) === needle) ??
        folders.find((f) => normalizeSearchText(f.name).includes(needle)) ??
        null;
      if (matched) {
        folderId = matched.id;
        parts.push(`in:${matched.name}`);
      }
    }

    if (parts.length === 0) return null;
    return {
      kind: 'apply-filter',
      id: 'apply-filter-board',
      summary: parts.join(' '),
      payload: {
        status: status ?? 'active',
        tags: tags ?? [],
        facets,
        ...(folderId !== undefined ? { folderId } : {}),
      },
    };
  }, [onApplyBoardFilter, parsedQuery, folders]);

  const indexedTags = useMemo<PaletteTagItem[]>(() => {
    const byKey = new Map<string, { tag: string; count: number }>();
    for (const entry of searchIndex.links) {
      const seenOnLink = new Set<string>();
      for (const { raw, norm } of entry.normTags) {
        if (!norm || seenOnLink.has(norm)) continue;
        seenOnLink.add(norm);
        const existing = byKey.get(norm);
        if (existing) {
          existing.count += 1;
        } else {
          byKey.set(norm, { tag: raw, count: 1 });
        }
      }
    }
    return Array.from(byKey.entries())
      .map(([norm, entry]) => ({
        kind: 'tag' as const,
        id: norm,
        tag: entry.tag,
        count: entry.count,
      }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }, [searchIndex.links]);

  const matchedTags = useMemo<PaletteTagItem[]>(() => {
    if (!trimmedQuery || indexedTags.length === 0) return [];
    if (parsedQuery.hasOperators && !isTagQuery) return [];
    if (isTagQuery) {
      const tagNeedle = normalizeSearchText(trimmedQuery.replace(/^#+/, ''));
      if (!tagNeedle) return indexedTags.slice(0, 12);
      const prefix: PaletteTagItem[] = [];
      const contains: PaletteTagItem[] = [];
      for (const item of indexedTags) {
        if (item.id.startsWith(tagNeedle)) {
          prefix.push(item);
        } else if (item.id.includes(tagNeedle)) {
          contains.push(item);
        }
      }
      return [...prefix, ...contains].slice(0, 10);
    }

    const normQuery = normalizeSearchText(trimmedQuery);
    if (!normQuery) return [];
    const tokens = normQuery.split(/\s+/).filter(Boolean);
    const prefix: PaletteTagItem[] = [];
    const contains: PaletteTagItem[] = [];
    for (const item of indexedTags) {
      if (!tokens.every((token) => item.id.includes(token))) continue;
      if (item.id.startsWith(normQuery)) {
        prefix.push(item);
      } else {
        contains.push(item);
      }
    }
    return [...prefix, ...contains].slice(0, 6);
  }, [trimmedQuery, parsedQuery.hasOperators, isTagQuery, indexedTags]);

  const quickAddItem = useMemo<PaletteQuickAddItem | null>(() => {
    const detected = detectQuickAddUrl(trimmedQuery);
    if (!detected) return null;
    return {
      kind: 'quick-add',
      id: 'quick-add-url',
      url: detected.url,
      displayUrl: detected.displayUrl,
    };
  }, [trimmedQuery]);

  const faviconCandidatesByLinkId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const hit of searchResult.links) {
      map.set(
        hit.link.id,
        getFaviconCandidates(hit.link.favicon, hit.link.domain, hit.link.url)
      );
    }
    return map;
  }, [searchResult.links]);

  const allActions = useMemo<PaletteActionItem[]>(() => {
    const actions: PaletteActionItem[] = [];

    if (onOpenAddModal) {
      actions.push({
        kind: 'action',
        id: 'add-tab',
        label: t.commandPalette.actionAddTab,
        description: t.commandPalette.actionAddTabDesc,
        keywords: normalizeSearchText(
          `add tab new link url save them tab lien ket moi ${t.commandPalette.actionAddTab} ${t.commandPalette.actionAddTabDesc}`
        ),
      });
    }

    actions.push({
      kind: 'action',
      id: 'create-group',
      label: t.commandPalette.actionCreateGroup,
      description: t.commandPalette.actionCreateGroupDesc,
      keywords: normalizeSearchText(
        `create new group folder column lane tao nhom thu muc moi ${t.commandPalette.actionCreateGroup} ${t.commandPalette.actionCreateGroupDesc}`
      ),
    });

    if (onOpenImportModal) {
      actions.push({
        kind: 'action',
        id: 'import-tabs',
        label: t.commandPalette.actionImportTabs,
        description: t.commandPalette.actionImportTabsDesc,
        keywords: normalizeSearchText(
          `import tabs bookmarks html json backup chrome nhap nhom dau trang ${t.commandPalette.actionImportTabs} ${t.commandPalette.actionImportTabsDesc}`
        ),
      });
    }

    if (onOpenHygieneStudio) {
      actions.push({
        kind: 'action',
        id: 'open-hygiene-studio',
        label: t.commandPalette.actionHygieneStudio,
        description: t.commandPalette.actionHygieneStudioDesc,
        keywords: normalizeSearchText(
          `hygiene cleanup clean scan health broken dead links duplicate duplicates merge tags tag manager don dep kiem tra link chet loi trung lap gop quan ly the ${t.commandPalette.actionHygieneStudio} ${t.commandPalette.actionHygieneStudioDesc}`
        ),
      });
    }

    actions.push({
      kind: 'action',
      id: 'toggle-view',
      label: t.commandPalette.actionToggleView,
      description:
        viewMode === 'kanban' ? t.board.viewList : t.board.viewKanban,
      keywords: normalizeSearchText(
        `view mode kanban list reading queue danh sach cot bang ${t.commandPalette.actionToggleView}`
      ),
    });

    if (onOpenShortcutsModal) {
      actions.push({
        kind: 'action',
        id: 'open-shortcuts',
        label: t.commandPalette.actionShortcuts,
        description: t.commandPalette.actionShortcutsDesc,
        keywords: normalizeSearchText(
          `shortcuts keyboard hotkeys help phim tat tro giup ? ${t.commandPalette.actionShortcuts} ${t.commandPalette.actionShortcutsDesc}`
        ),
      });
    }

    if (onOpenBackgroundModal) {
      actions.push({
        kind: 'action',
        id: 'customize-background',
        label: t.background.commandLabel,
        description: t.background.commandDesc,
        keywords: normalizeSearchText(
          `background wallpaper backdrop video mp4 webm gif hinh nen anh nen anh dong tuy chinh nen ${t.background.commandLabel} ${t.background.commandDesc}`
        ),
      });
    }

    const themeDesc = mode === 'dark' ? t.theme.lightTitle : t.theme.darkTitle;
    actions.push({
      kind: 'action',
      id: 'toggle-theme',
      label: t.commandPalette.actionToggleTheme,
      description: themeDesc,
      keywords: normalizeSearchText(
        `theme dark light mode appearance sang toi giao dien ${t.commandPalette.actionToggleTheme} ${themeDesc}`
      ),
    });

    const densityDesc =
      cardDensity === 'compact'
        ? t.header.densitySwitchToComfortableTitle
        : t.header.densitySwitchToCompactTitle;
    actions.push({
      kind: 'action',
      id: 'toggle-density',
      label: t.commandPalette.actionToggleDensity,
      description: densityDesc,
      keywords: normalizeSearchText(
        `density compact rich full cards che do the gon day du ${t.commandPalette.actionToggleDensity} ${densityDesc}`
      ),
    });

    const langDesc = lang === 'vi' ? t.header.langEnTitle : t.header.langViTitle;
    actions.push({
      kind: 'action',
      id: 'toggle-language',
      label: t.commandPalette.actionToggleLanguage,
      description: langDesc,
      keywords: normalizeSearchText(
        `language locale english vietnamese vi en ngon ngu tieng anh tieng viet ${t.commandPalette.actionToggleLanguage} ${langDesc}`
      ),
    });

    const cjkStateLabel = autoTranslateCjk
      ? t.header.autoTranslateCjkOn
      : t.header.autoTranslateCjkOff;
    const cjkDesc = `${t.header.autoTranslateCjkDesc} (${cjkStateLabel})`;
    actions.push({
      kind: 'action',
      id: 'toggle-auto-cjk',
      label: t.commandPalette.actionToggleAutoCjk,
      description: cjkDesc,
      keywords: normalizeSearchText(
        `translate cjk non-latin non latin khong phai latin east asian chinese japanese korean auto dich tieu de trung nhat han han tu dong a ${t.commandPalette.actionToggleAutoCjk} ${cjkDesc}`
      ),
    });

    if (hasWorkspaceData) {
      actions.push(
        {
          kind: 'action',
          id: 'export-bookmarks',
          label: t.exportWorkspace.bookmarksHtmlLabel,
          description: t.exportWorkspace.bookmarksHtmlDesc,
          keywords: normalizeSearchText(
            `export bookmarks html chrome edge firefox xuat dau trang ${t.exportWorkspace.bookmarksHtmlLabel} ${t.exportWorkspace.bookmarksHtmlDesc}`
          ),
        },
        {
          kind: 'action',
          id: 'export-json',
          label: t.exportWorkspace.jsonBackupLabel,
          description: t.exportWorkspace.jsonBackupDesc,
          keywords: normalizeSearchText(
            `export backup json tabflow xuat sao luu ${t.exportWorkspace.jsonBackupLabel} ${t.exportWorkspace.jsonBackupDesc}`
          ),
        },
        {
          kind: 'action',
          id: 'export-markdown',
          label: t.exportWorkspace.markdownLabel,
          description: t.exportWorkspace.markdownDesc,
          keywords: normalizeSearchText(
            `export markdown md notion obsidian github xuat markdown ${t.exportWorkspace.markdownLabel} ${t.exportWorkspace.markdownDesc}`
          ),
        },
        {
          kind: 'action',
          id: 'export-html',
          label: t.exportWorkspace.standaloneHtmlLabel,
          description: t.exportWorkspace.standaloneHtmlDesc,
          keywords: normalizeSearchText(
            `export standalone html page web xuat trang html ${t.exportWorkspace.standaloneHtmlLabel} ${t.exportWorkspace.standaloneHtmlDesc}`
          ),
        }
      );
    }

    return actions;
  }, [
    hasWorkspaceData,
    onOpenAddModal,
    onOpenImportModal,
    onOpenHygieneStudio,
    onOpenShortcutsModal,
    onOpenBackgroundModal,
    viewMode,
    mode,
    cardDensity,
    lang,
    autoTranslateCjk,
    t.commandPalette,
    t.board,
    t.background,
    t.theme,
    t.header,
    t.exportWorkspace,
  ]);

  const paletteActions = useMemo<PaletteActionItem[]>(() => {
    if (parsedQuery.hasOperators || isTagQuery) return [];
    const normQuery = normalizeSearchText(query);
    if (!normQuery) return allActions;
    const tokens = normQuery.split(/\s+/).filter(Boolean);
    return allActions.filter((action) =>
      tokens.every((token) => action.keywords.includes(token))
    );
  }, [allActions, parsedQuery.hasOperators, isTagQuery, query]);

  const showLoadingState = isLoading && !hasWorkspaceData;

  const flatItems = useMemo<PaletteItem[]>(() => {
    const quickAdd = quickAddItem ? [quickAddItem] : [];
    const applyFilter = applyFilterItem ? [applyFilterItem] : [];
    if (isTagQuery) {
      return [
        ...quickAdd,
        ...applyFilter,
        ...matchedTags,
        ...searchResult.folders,
        ...searchResult.links,
        ...paletteActions,
      ];
    }
    return [
      ...quickAdd,
      ...applyFilter,
      ...searchResult.folders,
      ...searchResult.links,
      ...matchedTags,
      ...paletteActions,
    ];
  }, [
    quickAddItem,
    applyFilterItem,
    isTagQuery,
    matchedTags,
    searchResult.folders,
    searchResult.links,
    paletteActions,
  ]);

  const flatIndexById = useMemo(() => {
    const map = new Map<string, number>();
    flatItems.forEach((item, idx) => {
      map.set(getOptionId(item), idx);
    });
    return map;
  }, [flatItems]);

  const showListbox = !showLoadingState && flatItems.length > 0;

  const clampedActiveIndex =
    !showListbox ? -1 : Math.min(activeIndex, flatItems.length - 1);

  const activeItem =
    clampedActiveIndex >= 0 ? flatItems[clampedActiveIndex] ?? null : null;
  const activeOptionId = activeItem ? getOptionId(activeItem) : undefined;

  const activeLinkExternal = useMemo(() => {
    if (!showListbox || !activeItem || activeItem.kind !== 'link') return null;
    const safeUrl = toHttpUrlOrEmpty(activeItem.link.url);
    if (!safeUrl) return null;
    const displayTitle =
      activeItem.link.title?.trim() ||
      activeItem.cleanDomain ||
      activeItem.link.url;
    return { link: activeItem.link, safeUrl, displayTitle };
  }, [showListbox, activeItem]);

  useEffect(() => {
    if (!isOpen || !keyboardNavRef.current || !activeOptionId) return;
    keyboardNavRef.current = false;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, activeOptionId, clampedActiveIndex]);

  const runExport = useCallback(
    async (
      kind:
        | 'export-bookmarks'
        | 'export-json'
        | 'export-markdown'
        | 'export-html'
    ) => {
      if (isExportingRef.current) return;
      isExportingRef.current = true;
      let ok = false;
      try {
        await ensureArchivedLinksLoaded();
        const latest = useLinkStore.getState();
        const {
          buildExportFilename,
          buildMarkdownExport,
          buildStandaloneHtmlExport,
          serializeWorkspaceToBookmarksHtml,
          serializeWorkspaceToJson,
          triggerBrowserDownload,
        } = await import('@/lib/workspace-export');
        if (kind === 'export-bookmarks') {
          ok = triggerBrowserDownload(
            serializeWorkspaceToBookmarksHtml(latest.folders, latest.links),
            buildExportFilename('bookmarks'),
            'text/html;charset=utf-8'
          );
        } else if (kind === 'export-json') {
          ok = triggerBrowserDownload(
            serializeWorkspaceToJson(latest.folders, latest.links),
            buildExportFilename('json'),
            'application/json;charset=utf-8'
          );
        } else if (kind === 'export-markdown') {
          ok = triggerBrowserDownload(
            buildMarkdownExport(latest.folders, latest.links),
            buildExportFilename('markdown'),
            'text/markdown;charset=utf-8'
          );
        } else {
          ok = triggerBrowserDownload(
            buildStandaloneHtmlExport(latest.folders, latest.links),
            buildExportFilename('html'),
            'text/html;charset=utf-8'
          );
        }
      } catch {
        ok = false;
      } finally {
        isExportingRef.current = false;
      }
      if (!ok) {
        useLinkStore.setState({ errorMessage: t.exportWorkspace.exportFailed });
      }
      if (isOpenRef.current) {
        closeAndRestoreFocus();
      }
    },
    [
      ensureArchivedLinksLoaded,
      t.exportWorkspace.exportFailed,
      closeAndRestoreFocus,
    ]
  );

  const handleCopyActiveLinkUrl = useCallback(
    async (url: string) => {
      const copied = await copyTextToClipboard(url);
      if (!copied || !isOpenRef.current) return;
      setCopiedUrlNotice(true);
      clearCopyNoticeTimer();
      if (typeof window !== 'undefined') {
        copyNoticeTimerRef.current = window.setTimeout(() => {
          copyNoticeTimerRef.current = null;
          setCopiedUrlNotice(false);
        }, 1800);
      }
    },
    [clearCopyNoticeTimer]
  );

  const activateItem = useCallback(
    (
      item: PaletteItem,
      openInNewTab: boolean,
      openAndArchive = false
    ) => {
      if (item.kind === 'quick-add') {
        const state = useLinkStore.getState();
        const targetFolderId =
          state.activeFolderId &&
          state.folders.some((f) => f.id === state.activeFolderId)
            ? state.activeFolderId
            : state.folders
                .filter((f) => !f.parent_id)
                .sort((a, b) => a.order_index - b.order_index)[0]?.id ??
              state.folders[0]?.id ??
              null;
        closeWithoutRestore();
        void addLink({
          url: item.url,
          folder_id: targetFolderId,
          tags: [],
          status: LinkStatus.UNREAD,
        });
        return;
      }

      if (item.kind === 'apply-filter') {
        closeWithoutRestore();
        onApplyBoardFilter?.(item.payload);
        return;
      }

      if (item.kind === 'tag') {
        closeWithoutRestore();
        onFilterByTag?.(item.tag);
        return;
      }

      if (item.kind === 'link') {
        if (openAndArchive) {
          const safeUrl = toHttpUrlOrEmpty(item.link.url);
          if (safeUrl) {
            window.open(safeUrl, '_blank', 'noopener,noreferrer');
          }
          if (item.link.status !== LinkStatus.ARCHIVED) {
            void updateLink(item.link.id, { status: LinkStatus.ARCHIVED });
          }
          closeAndRestoreFocus();
          return;
        }
        if (openInNewTab) {
          const safeUrl = toHttpUrlOrEmpty(item.link.url);
          if (safeUrl) {
            window.open(safeUrl, '_blank', 'noopener,noreferrer');
          }
          closeAndRestoreFocus();
          return;
        }
        closeWithoutRestore();
        highlightLink(item.link.id);
        return;
      }

      if (item.kind === 'folder') {
        closeWithoutRestore();
        if (item.folder.collapsed) {
          void updateFolder(item.folder.id, { collapsed: false });
        }
        setActiveFolderId(item.folder.id);
        requestAnimationFrame(() => {
          scrollToBoardColumn(item.folder.id);
          const colEl = document.getElementById(
            `tab-group-col-${item.folder.id}`
          );
          if (colEl instanceof HTMLElement) {
            if (!colEl.hasAttribute('tabindex')) {
              colEl.tabIndex = -1;
            }
            colEl.focus({ preventScroll: true });
          }
        });
        return;
      }

      switch (item.id) {
        case 'add-tab':
          closeWithoutRestore();
          onOpenAddModal?.();
          return;
        case 'create-group': {
          closeWithoutRestore();
          const currentCount = useLinkStore.getState().folders.length;
          void createFolder(
            t.board.defaultNewGroupName,
            null,
            pickNextTabGroupColor(currentCount)
          ).then((created) => {
            if (!created) return;
            useLinkStore.setState({ newlyCreatedGroupId: created.id });
            requestAnimationFrame(() => {
              scrollToBoardColumn(created.id);
            });
          });
          return;
        }
        case 'import-tabs':
          closeWithoutRestore();
          onOpenImportModal?.();
          return;
        case 'open-hygiene-studio':
          closeWithoutRestore();
          onOpenHygieneStudio?.();
          return;
        case 'toggle-view':
          toggleViewMode();
          closeAndRestoreFocus();
          return;
        case 'open-shortcuts':
          closeWithoutRestore();
          onOpenShortcutsModal?.();
          return;
        case 'customize-background':
          closeWithoutRestore();
          onOpenBackgroundModal?.();
          return;
        case 'toggle-theme':
          switchThemeInstant(() => {
            flushSync(() => {
              setMode(mode === 'dark' ? 'light' : 'dark');
            });
          });
          closeAndRestoreFocus();
          return;
        case 'toggle-density':
          setCardDensity(cardDensity === 'compact' ? 'rich' : 'compact');
          closeAndRestoreFocus();
          return;
        case 'toggle-language':
          setLanguage(lang === 'vi' ? 'en' : 'vi');
          closeAndRestoreFocus();
          return;
        case 'toggle-auto-cjk':
          setAutoTranslateCjk(!autoTranslateCjk);
          closeAndRestoreFocus();
          return;
        case 'export-bookmarks':
        case 'export-json':
        case 'export-markdown':
        case 'export-html':
          void runExport(item.id);
          return;
      }
    },
    [
      addLink,
      autoTranslateCjk,
      cardDensity,
      closeAndRestoreFocus,
      closeWithoutRestore,
      createFolder,
      highlightLink,
      lang,
      mode,
      onApplyBoardFilter,
      onFilterByTag,
      onOpenAddModal,
      onOpenBackgroundModal,
      onOpenHygieneStudio,
      onOpenImportModal,
      onOpenShortcutsModal,
      runExport,
      setActiveFolderId,
      setAutoTranslateCjk,
      setCardDensity,
      setLanguage,
      setMode,
      t.board.defaultNewGroupName,
      toggleViewMode,
      updateFolder,
      updateLink,
    ]
  );

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;

    if (e.key === 'ArrowDown') {
      if (!showListbox) return;
      e.preventDefault();
      keyboardNavRef.current = true;
      setActiveIndex((clampedActiveIndex + 1) % flatItems.length);
      return;
    }

    if (e.key === 'ArrowUp') {
      if (!showListbox) return;
      e.preventDefault();
      keyboardNavRef.current = true;
      setActiveIndex((clampedActiveIndex - 1 + flatItems.length) % flatItems.length);
      return;
    }

    if (
      (e.metaKey || e.ctrlKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'c' &&
      activeLinkExternal
    ) {
      const el = inputRef.current;
      const hasSelection =
        el !== null &&
        el.selectionStart !== null &&
        el.selectionEnd !== null &&
        el.selectionStart !== el.selectionEnd;
      if (!hasSelection) {
        e.preventDefault();
        void handleCopyActiveLinkUrl(activeLinkExternal.safeUrl);
        return;
      }
    }

    if (e.key === 'Enter' && showListbox && activeItem) {
      e.preventDefault();
      if (e.altKey && activeItem.kind === 'link') {
        activateItem(activeItem, true, true);
        return;
      }
      const openExternal = e.shiftKey || e.metaKey || e.ctrlKey;
      activateItem(activeItem, openExternal, false);
    }
  };

  const totalVisibleMatches = flatItems.length;
  const totalAllMatches =
    (quickAddItem ? 1 : 0) +
    (applyFilterItem ? 1 : 0) +
    searchResult.totalMatchedFolders +
    searchResult.totalMatchedLinks +
    matchedTags.length +
    paletteActions.length;
  const remainingLinksCount = Math.max(
    0,
    searchResult.totalMatchedLinks - searchResult.links.length
  );
  const quickAddOptionId = quickAddItem ? getOptionId(quickAddItem) : '';
  const quickAddFlatIdx = quickAddItem
    ? (flatIndexById.get(quickAddOptionId) ?? 0)
    : -1;
  const isQuickAddActive =
    quickAddItem !== null && quickAddFlatIdx === clampedActiveIndex;
  const applyFilterOptionId = applyFilterItem
    ? getOptionId(applyFilterItem)
    : '';
  const applyFilterFlatIdx = applyFilterItem
    ? (flatIndexById.get(applyFilterOptionId) ?? 0)
    : -1;
  const isApplyFilterActive =
    applyFilterItem !== null && applyFilterFlatIdx === clampedActiveIndex;

  const renderActionIcon = (id: PaletteActionId, isActive: boolean) => {
    const cls = `w-4 h-4 shrink-0 ${
      isActive ? 'text-[var(--tf-text)]' : 'text-[var(--tf-text-secondary)]'
    }`;
    switch (id) {
      case 'add-tab':
        return <Plus className={cls} aria-hidden="true" />;
      case 'create-group':
        return <FolderPlus className={cls} aria-hidden="true" />;
      case 'import-tabs':
        return <Upload className={cls} aria-hidden="true" />;
      case 'open-hygiene-studio':
        return (
          <Sparkles
            className="w-4 h-4 shrink-0 text-[var(--tf-accent-text)]"
            aria-hidden="true"
          />
        );
      case 'toggle-view':
        return <Columns3 className={cls} aria-hidden="true" />;
      case 'open-shortcuts':
        return <Keyboard className={cls} aria-hidden="true" />;
      case 'customize-background':
        return <ImageIcon className={cls} aria-hidden="true" />;
      case 'toggle-theme':
        return mode === 'dark' ? (
          <Sun className={cls} aria-hidden="true" />
        ) : (
          <Moon className={cls} aria-hidden="true" />
        );
      case 'toggle-density':
        return <LayoutList className={cls} aria-hidden="true" />;
      case 'toggle-language':
        return <Languages className={cls} aria-hidden="true" />;
      case 'toggle-auto-cjk':
        return <Languages className={cls} aria-hidden="true" />;
      case 'export-bookmarks':
        return <FileCode2 className={cls} aria-hidden="true" />;
      case 'export-json':
        return <FileJson2 className={cls} aria-hidden="true" />;
      case 'export-markdown':
        return <FileText className={cls} aria-hidden="true" />;
      case 'export-html':
        return <Globe className={cls} aria-hidden="true" />;
    }
  };

  const renderTagsSection = (hasPrecedingSection: boolean) => {
    if (matchedTags.length === 0) return null;
    return (
      <div
        role="group"
        aria-labelledby="command-palette-section-tags"
        className={`space-y-0.5 ${
          hasPrecedingSection ? 'pt-2 border-t border-[var(--tf-border)]' : ''
        }`}
      >
        <div
          id="command-palette-section-tags"
          role="presentation"
          className="px-2.5 py-1 tf-text-sm font-semibold text-[var(--tf-text-muted)]"
        >
          {t.commandPalette.tagsSection}
        </div>
        {matchedTags.map((tagItem) => {
          const optionId = getOptionId(tagItem);
          const flatIdx = flatIndexById.get(optionId) ?? -1;
          const isActive = flatIdx === clampedActiveIndex;
          return (
            <div
              key={tagItem.id}
              id={optionId}
              role="option"
              aria-selected={isActive}
              data-testid={`command-palette-tag-${tagItem.id}`}
              onMouseMove={() => {
                if (flatIdx >= 0 && clampedActiveIndex !== flatIdx) {
                  setActiveIndex(flatIdx);
                }
              }}
              onClick={() => activateItem(tagItem, false)}
              className={`flex items-center justify-between gap-2.5 min-h-[44px] md:min-h-0 touch:min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                isActive
                  ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                  : 'border-l-transparent text-[var(--tf-text-secondary)] hover:bg-[var(--tf-surface)]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Hash
                  className={`w-4 h-4 shrink-0 ${
                    isActive
                      ? 'text-[var(--tf-accent-text)]'
                      : 'text-[var(--tf-text-muted)]'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="tf-text-body font-medium text-[var(--tf-text)] truncate">
                    #{tagItem.tag}
                  </p>
                  <p
                    className={`tf-text-sm truncate ${
                      isActive
                        ? 'text-[var(--tf-text-secondary)]'
                        : 'text-[var(--tf-text-muted)]'
                    }`}
                  >
                    {t.commandPalette.filterTagHint(tagItem.tag)}
                  </p>
                </div>
              </div>
              <span
                className={`tf-text-sm tf-tabular shrink-0 ${
                  isActive
                    ? 'text-[var(--tf-text-secondary)]'
                    : 'text-[var(--tf-text-muted)]'
                }`}
              >
                {t.sidebar.formatTabCount(tagItem.count)}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'command-palette-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-state={dataState}
      data-testid="command-palette-dialog"
      onClick={(e) => {
        if (isClosing) return;
        if (e.target === e.currentTarget) {
          closeAndRestoreFocus();
        }
      }}
      className={`fixed inset-0 z-[60] flex items-start justify-center px-3 sm:px-4 pt-[6svh] sm:pt-[12svh] bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-xl max-h-[82dvh] flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden origin-top ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <h2 id="command-palette-title" className="sr-only">
          {t.commandPalette.dialogTitle}
        </h2>

        <div className="shrink-0 flex items-center gap-2 px-3.5 py-2.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]">
          <Search
            className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
            aria-hidden="true"
          />
          <label htmlFor="command-palette-input" className="sr-only">
            {t.commandPalette.inputLabel}
          </label>
          <input
            id="command-palette-input"
            ref={inputRef}
            data-testid="command-palette-input"
            type="text"
            role="combobox"
            aria-expanded={showListbox}
            aria-controls={showListbox ? 'command-palette-listbox' : undefined}
            aria-activedescendant={showListbox ? activeOptionId : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
              setVisibleLinkLimit(INITIAL_LINK_LIMIT);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder={t.commandPalette.inputPlaceholder}
            className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-1.5 py-1 rounded-[var(--tf-radius-sm)] bg-transparent tf-text-body text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)]"
          />
          {query.length > 0 && (
            <button
              type="button"
              data-testid="command-palette-clear"
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                setVisibleLinkLimit(INITIAL_LINK_LIMIT);
                inputRef.current?.focus();
              }}
              aria-label={t.commandPalette.clearSearchAria}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={closeAndRestoreFocus}
            aria-label={t.commandPalette.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 px-2.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] tf-text-sm tf-tabular font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4 md:hidden" aria-hidden="true" />
            <span className="hidden md:inline">Esc</span>
          </button>
        </div>

        {!trimmedQuery && hasWorkspaceData && (
          <div className="shrink-0 px-3.5 py-1.5 border-b border-[var(--tf-border)] bg-[var(--tf-canvas)]/70 tf-card-meta text-[var(--tf-text-muted)] truncate">
            {t.commandPalette.operatorsTip}
          </div>
        )}

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {showLoadingState
            ? ''
            : trimmedQuery
            ? flatItems.length === 0
              ? t.commandPalette.noResultsTitle(trimmedQuery)
              : t.commandPalette.resultsSummary(totalVisibleMatches, totalAllMatches)
            : ''}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-3">
          {showLoadingState ? (
            <div
              role="status"
              aria-busy="true"
              data-testid="command-palette-loading"
              className="px-3 py-6 space-y-3"
            >
              <div className="flex items-center justify-center gap-2 tf-text-sm text-[var(--tf-text-secondary)]">
                <Loader2
                  className="w-4 h-4 animate-spin text-[var(--tf-accent)] shrink-0"
                  aria-hidden="true"
                />
                <span>{t.auth.loading}</span>
              </div>
              <div aria-hidden="true" className="space-y-1.5">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2.5 min-h-[44px] md:min-h-[42px] touch:min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] bg-[var(--tf-surface)] animate-pulse"
                  >
                    <span className="w-4 h-4 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)] shrink-0" />
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div
                        className={`h-3.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)] ${
                          i === 0 ? 'w-3/5' : i === 1 ? 'w-2/3' : 'w-1/2'
                        }`}
                      />
                      <div className="h-2.5 w-1/3 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)] opacity-70" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {!hasWorkspaceData && !trimmedQuery && (
                <div
                  data-testid="command-palette-empty-workspace"
                  className={`px-4 text-center ${
                    flatItems.length === 0
                      ? 'py-10 space-y-2'
                      : 'py-6 space-y-1.5'
                  }`}
                >
                  <p className="tf-heading text-[var(--tf-text)]">
                    {t.commandPalette.emptyWorkspaceTitle}
                  </p>
                  <p className="tf-text-body text-[var(--tf-text-muted)] max-w-sm mx-auto">
                    {t.commandPalette.emptyWorkspaceDesc}
                  </p>
                </div>
              )}

              {flatItems.length === 0 &&
                (hasWorkspaceData || Boolean(trimmedQuery)) && (
                  <div
                    data-testid="command-palette-no-results"
                    className="px-4 py-10 text-center space-y-3"
                  >
                    <div className="space-y-1.5">
                      <p className="tf-heading text-[var(--tf-text)]">
                        {t.commandPalette.noResultsTitle(trimmedQuery)}
                      </p>
                      <p className="tf-text-body text-[var(--tf-text-muted)] max-w-sm mx-auto">
                        {t.commandPalette.noResultsDesc}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="command-palette-reset-btn"
                      onClick={() => {
                        setQuery('');
                        setActiveIndex(0);
                        setVisibleLinkLimit(INITIAL_LINK_LIMIT);
                        inputRef.current?.focus();
                      }}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
                    >
                      {t.commandPalette.resetSearchBtn}
                    </button>
                  </div>
                )}

              {showListbox && (
                <div
                  id="command-palette-listbox"
                  role="listbox"
                  aria-label={t.commandPalette.resultsAria}
                  className="space-y-3"
                >
                  {quickAddItem && (
                    <div
                      role="group"
                      aria-labelledby="command-palette-section-quick-add"
                      className="space-y-0.5"
                    >
                      <div
                        id="command-palette-section-quick-add"
                        role="presentation"
                        className="sr-only"
                      >
                        {t.commandPalette.actionAddTab}
                      </div>
                      <div
                        id={quickAddOptionId}
                        role="option"
                        aria-selected={isQuickAddActive}
                        data-testid="command-palette-quick-add"
                        onMouseMove={() => {
                          if (clampedActiveIndex !== quickAddFlatIdx) {
                            setActiveIndex(quickAddFlatIdx);
                          }
                        }}
                        onClick={() => activateItem(quickAddItem, false)}
                        className={`flex items-center gap-2.5 min-h-[44px] md:min-h-0 touch:min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                          isQuickAddActive
                            ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                            : 'border-l-transparent bg-[var(--tf-surface)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
                        }`}
                      >
                        <PlusCircle
                          className="w-4 h-4 shrink-0 text-[var(--tf-accent-text)]"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="tf-text-body font-semibold text-[var(--tf-text)] truncate">
                            {t.commandPalette.quickAddUrl(quickAddItem.displayUrl)}
                          </p>
                          <p className="tf-text-sm text-[var(--tf-text-secondary)] truncate">
                            {t.commandPalette.quickAddUrlHint}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {applyFilterItem && (
                    <div
                      role="group"
                      aria-labelledby="command-palette-section-apply-filter"
                      className="space-y-0.5"
                    >
                      <div
                        id="command-palette-section-apply-filter"
                        role="presentation"
                        className="sr-only"
                      >
                        {t.commandPalette.applyFilterToBoard}
                      </div>
                      <div
                        id={applyFilterOptionId}
                        role="option"
                        aria-selected={isApplyFilterActive}
                        data-testid="command-palette-apply-filter"
                        onMouseMove={() => {
                          if (clampedActiveIndex !== applyFilterFlatIdx) {
                            setActiveIndex(applyFilterFlatIdx);
                          }
                        }}
                        onClick={() => activateItem(applyFilterItem, false)}
                        className={`flex items-center gap-2.5 min-h-[44px] md:min-h-0 touch:min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                          isApplyFilterActive
                            ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                            : 'border-l-transparent bg-[var(--tf-surface)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
                        }`}
                      >
                        <Filter
                          className="w-4 h-4 shrink-0 text-[var(--tf-accent-text)]"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="tf-text-body font-semibold text-[var(--tf-text)] truncate">
                            {t.commandPalette.applyFilterToBoard}
                          </p>
                          <p className="tf-text-sm text-[var(--tf-text-secondary)] truncate">
                            {t.commandPalette.applyFilterToBoardDesc(
                              applyFilterItem.summary
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {isTagQuery &&
                    renderTagsSection(
                      Boolean(quickAddItem) || Boolean(applyFilterItem)
                    )}

                  {searchResult.folders.length > 0 && (
                    <div
                      role="group"
                      aria-labelledby="command-palette-section-groups"
                      className={`space-y-0.5 ${
                        Boolean(quickAddItem) ||
                        Boolean(applyFilterItem) ||
                        (isTagQuery && matchedTags.length > 0)
                          ? 'pt-2 border-t border-[var(--tf-border)]'
                          : ''
                      }`}
                    >
                      <div
                        id="command-palette-section-groups"
                        role="presentation"
                        className="px-2.5 py-1 tf-text-sm font-semibold text-[var(--tf-text-muted)]"
                      >
                        {t.commandPalette.sectionGroups}
                      </div>
                      {searchResult.folders.map((hit) => {
                        const optionId = getOptionId(hit);
                        const flatIdx = flatIndexById.get(optionId) ?? -1;
                        const isActive = flatIdx === clampedActiveIndex;
                        const colorKey =
                          typeof hit.folder.color === 'string'
                            ? hit.folder.color
                            : 'blue';
                        const style = Object.prototype.hasOwnProperty.call(
                          groupStyles,
                          colorKey
                        )
                          ? groupStyles[colorKey]
                          : groupStyles.blue;

                        return (
                          <div
                            key={hit.folder.id}
                            id={optionId}
                            role="option"
                            aria-selected={isActive}
                            data-testid={`command-palette-folder-${hit.folder.id}`}
                            onMouseMove={() => {
                              if (flatIdx >= 0 && clampedActiveIndex !== flatIdx) {
                                setActiveIndex(flatIdx);
                              }
                            }}
                            onClick={() => activateItem(hit, false)}
                            className={`flex items-center justify-between gap-2.5 min-h-[44px] md:min-h-0 touch:min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                              isActive
                                ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                                : 'border-l-transparent text-[var(--tf-text-secondary)] hover:bg-[var(--tf-surface)]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${style.dot}`}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 truncate">
                                {hit.parentPath && (
                                  <span
                                    className={`tf-text-sm font-normal ${
                                      isActive
                                        ? 'text-[var(--tf-text-secondary)]'
                                        : 'text-[var(--tf-text-muted)]'
                                    }`}
                                  >
                                    {hit.parentPath} /{' '}
                                  </span>
                                )}
                                <span className="tf-text-body font-medium text-[var(--tf-text)]">
                                  {hit.folder.name}
                                </span>
                              </span>
                            </div>
                            <span
                              className={`tf-text-sm tf-tabular shrink-0 ${
                                isActive
                                  ? 'text-[var(--tf-text-secondary)]'
                                  : 'text-[var(--tf-text-muted)]'
                              }`}
                            >
                              {t.sidebar.formatTabCount(hit.linkCount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {searchResult.links.length > 0 && (
                    <div
                      role="group"
                      aria-labelledby="command-palette-section-tabs"
                      className={`space-y-0.5 ${
                        Boolean(quickAddItem) ||
                        Boolean(applyFilterItem) ||
                        searchResult.folders.length > 0 ||
                        (isTagQuery && matchedTags.length > 0)
                          ? 'pt-2 border-t border-[var(--tf-border)]'
                          : ''
                      }`}
                    >
                      <div
                        id="command-palette-section-tabs"
                        role="presentation"
                        className="px-2.5 py-1 flex items-center justify-between gap-2 tf-text-sm font-semibold text-[var(--tf-text-muted)]"
                      >
                        <span>
                          {trimmedQuery
                            ? t.commandPalette.sectionTabs
                            : t.commandPalette.sectionRecentTabs}
                        </span>
                        <span className="font-normal tf-tabular">
                          {t.commandPalette.resultsSummary(
                            searchResult.links.length,
                            searchResult.totalMatchedLinks
                          )}
                        </span>
                      </div>
                      {searchResult.links.map((hit) => {
                        const optionId = getOptionId(hit);
                        const flatIdx = flatIndexById.get(optionId) ?? -1;
                        const isActive = flatIdx === clampedActiveIndex;
                        const displayTitle =
                          hit.link.title?.trim() || hit.cleanDomain || hit.link.url;
                        const faviconCandidates =
                          faviconCandidatesByLinkId.get(hit.link.id) ?? [];
                        const faviconStageKey = `${hit.link.id}:${hit.link.favicon || ''}`;
                        const faviconStage =
                          faviconStages[faviconStageKey] ?? 0;
                        const faviconUrl =
                          faviconCandidates[faviconStage] ?? '';
                        const showFavicon = Boolean(faviconUrl);
                        const folderDot =
                          typeof hit.folderColor === 'string' &&
                          Object.prototype.hasOwnProperty.call(
                            groupStyles,
                            hit.folderColor
                          )
                            ? groupStyles[hit.folderColor].dot
                            : null;

                        const visibleMatchedTag = hit.matchedTag
                          ? filterVisibleTags([hit.matchedTag])[0] ?? null
                          : null;
                        const dupInfo = duplicateMap.get(hit.link.id);
                        const isReading = hit.link.status === LinkStatus.READING;
                        const isArchived = hit.link.status === LinkStatus.ARCHIVED;
                        const isBroken = isLinkBroken(hit.link);

                        return (
                          <div
                            key={hit.link.id}
                            id={optionId}
                            role="option"
                            aria-selected={isActive}
                            data-testid={`command-palette-link-${hit.link.id}`}
                            onMouseMove={() => {
                              if (flatIdx >= 0 && clampedActiveIndex !== flatIdx) {
                                setActiveIndex(flatIdx);
                              }
                            }}
                            onClick={() => activateItem(hit, false)}
                            className={`flex items-center gap-2.5 min-w-0 min-h-[44px] md:min-h-0 touch:min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                              isActive
                                ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                                : 'border-l-transparent text-[var(--tf-text-secondary)] hover:bg-[var(--tf-surface)]'
                            }`}
                          >
                            {showFavicon ? (
                              <img
                                src={faviconUrl}
                                alt=""
                                width={16}
                                height={16}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                onError={() => {
                                  setFaviconStages((prev) => {
                                    const current = prev[faviconStageKey] ?? 0;
                                    if (current >= faviconCandidates.length) {
                                      return prev;
                                    }
                                    return {
                                      ...prev,
                                      [faviconStageKey]: current + 1,
                                    };
                                  });
                                }}
                                className="w-4 h-4 rounded-[var(--tf-radius-xs)] object-contain shrink-0"
                              />
                            ) : (
                              <Globe
                                className={`w-4 h-4 shrink-0 ${
                                  isActive
                                    ? 'text-[var(--tf-text)]'
                                    : 'text-[var(--tf-text-muted)]'
                                }`}
                                aria-hidden="true"
                              />
                            )}

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {hit.link.pinned && (
                                  <Pin
                                    className="w-3 h-3 text-[var(--tf-accent)] shrink-0"
                                    aria-label={t.board.pinnedBadge}
                                  />
                                )}
                                <p className="tf-text-body font-medium text-[var(--tf-text)] truncate">
                                  {displayTitle}
                                </p>
                              </div>
                              <div
                                className={`flex flex-wrap items-center gap-1.5 tf-text-sm ${
                                  isActive
                                    ? 'text-[var(--tf-text-secondary)]'
                                    : 'text-[var(--tf-text-muted)]'
                                }`}
                              >
                                <span className="shrink-0 max-w-[40%] truncate">
                                  {hit.channelName || hit.cleanDomain}
                                </span>
                                <span aria-hidden="true" className="shrink-0">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1.5 min-w-0 truncate max-w-[42%]">
                                  {folderDot && (
                                    <span
                                      className={`w-2 h-2 rounded-full shrink-0 ${folderDot}`}
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="truncate">
                                    {hit.folderPath ??
                                      hit.folderName ??
                                      t.commandPalette.ungroupedLabel}
                                  </span>
                                </span>
                                {isReading && (
                                  <span className="px-1.5 py-[1px] rounded-full bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-card-meta font-semibold shrink-0">
                                    {t.filters.readingBadge}
                                  </span>
                                )}
                                {isArchived && (
                                  <span className="px-1.5 py-[1px] rounded-full bg-[var(--tf-surface)] border border-[var(--tf-border-control)] text-[var(--tf-text-muted)] tf-card-meta shrink-0">
                                    {t.filters.archivedBadge}
                                  </span>
                                )}
                                {isBroken && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] tf-card-meta font-semibold shrink-0">
                                    <AlertCircle className="w-2.5 h-2.5" aria-hidden="true" />
                                    <span>{t.board.brokenBadge(hit.link.http_status!)}</span>
                                  </span>
                                )}
                                {dupInfo && (
                                  <span
                                    style={{
                                      borderColor: dupInfo.cssVar,
                                      backgroundColor: dupInfo.softCssVar,
                                      color: dupInfo.cssVar,
                                    }}
                                    className="px-1.5 py-[1px] rounded-full border tf-card-meta font-semibold tf-tabular shrink-0"
                                  >
                                    ×{dupInfo.totalCopies}
                                  </span>
                                )}
                                {visibleMatchedTag && (
                                  <>
                                    <span aria-hidden="true" className="shrink-0">
                                      ·
                                    </span>
                                    <span className="text-[var(--tf-accent-text)] font-medium shrink-0">
                                      #{visibleMatchedTag}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {remainingLinksCount > 0 && (
                        <button
                          type="button"
                          data-testid="command-palette-show-more"
                          onClick={() => {
                            setVisibleLinkLimit((prev) => prev + LINK_LIMIT_STEP);
                            inputRef.current?.focus();
                          }}
                          className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] mt-1 px-2.5 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-accent-text)] tf-text-sm font-medium transition-colors tf-press"
                        >
                          {t.commandPalette.showMoreResults(remainingLinksCount)}
                        </button>
                      )}
                    </div>
                  )}

                  {!isTagQuery &&
                    renderTagsSection(
                      Boolean(quickAddItem) ||
                        Boolean(applyFilterItem) ||
                        searchResult.folders.length > 0 ||
                        searchResult.links.length > 0
                    )}

                  {paletteActions.length > 0 && (
                    <div
                      role="group"
                      aria-labelledby="command-palette-section-actions"
                      className={`space-y-0.5 ${
                        Boolean(quickAddItem) ||
                        Boolean(applyFilterItem) ||
                        searchResult.folders.length > 0 ||
                        searchResult.links.length > 0 ||
                        matchedTags.length > 0 ||
                        (!hasWorkspaceData && !trimmedQuery)
                          ? 'pt-2 border-t border-[var(--tf-border)]'
                          : ''
                      }`}
                    >
                      <div
                        id="command-palette-section-actions"
                        role="presentation"
                        className="px-2.5 py-1 tf-text-sm font-semibold text-[var(--tf-text-muted)]"
                      >
                        {t.commandPalette.sectionActions}
                      </div>
                      {paletteActions.map((action) => {
                        const optionId = getOptionId(action);
                        const flatIdx = flatIndexById.get(optionId) ?? -1;
                        const isActive = flatIdx === clampedActiveIndex;

                        return (
                          <div
                            key={action.id}
                            id={optionId}
                            role="option"
                            aria-selected={isActive}
                            data-testid={`command-palette-action-${action.id}`}
                            onMouseMove={() => {
                              if (flatIdx >= 0 && clampedActiveIndex !== flatIdx) {
                                setActiveIndex(flatIdx);
                              }
                            }}
                            onClick={() => activateItem(action, false)}
                            className={`flex items-center justify-between gap-2.5 min-h-[44px] md:min-h-0 touch:min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                              isActive
                                ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                                : 'border-l-transparent text-[var(--tf-text-secondary)] hover:bg-[var(--tf-surface)]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {renderActionIcon(action.id, isActive)}
                              <div className="min-w-0">
                                <p className="tf-text-body font-medium text-[var(--tf-text)] truncate">
                                  {action.label}
                                </p>
                                <p
                                  className={`tf-text-sm truncate ${
                                    isActive
                                      ? 'text-[var(--tf-text-secondary)]'
                                      : 'text-[var(--tf-text-muted)]'
                                  }`}
                                >
                                  {action.description}
                                </p>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {activeLinkExternal && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 sm:py-2 border-t border-[var(--tf-border)] bg-[var(--tf-surface)]">
            <span className="min-w-0 flex-1 truncate tf-text-sm text-[var(--tf-text-secondary)]">
              {activeLinkExternal.displayTitle}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="command-palette-copy-url"
                onClick={() => void handleCopyActiveLinkUrl(activeLinkExternal.safeUrl)}
                className="inline-flex items-center justify-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press whitespace-nowrap"
              >
                {copiedUrlNotice ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[var(--tf-accent-text)]" aria-hidden="true" />
                    <span>{t.board.copiedUrl}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">{t.board.copyUrl}</span>
                  </>
                )}
              </button>
              {activeLinkExternal.link.status !== LinkStatus.ARCHIVED && (
                <button
                  type="button"
                  data-testid="command-palette-open-archive"
                  onClick={() => {
                    if (activeItem?.kind === 'link') {
                      activateItem(activeItem, true, true);
                    }
                  }}
                  className="inline-flex items-center justify-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-accent-text)] hover:bg-[var(--tf-accent-soft)] transition-colors tf-press whitespace-nowrap"
                >
                  <span>{t.board.openAndArchive}</span>
                </button>
              )}
              <a
                href={activeLinkExternal.safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="command-palette-open-external"
                onClick={() => closeWithoutRestore()}
                aria-label={t.commandPalette.openExternalAria(
                  activeLinkExternal.displayTitle
                )}
                title={t.commandPalette.openExternalTitle}
                className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.commandPalette.openExternalTitle}</span>
              </a>
            </div>
          </div>
        )}

        <div className="hidden sm:flex shrink-0 items-center justify-between gap-3 px-4 py-2 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] tf-card-meta text-[var(--tf-text-muted)]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
                ↑↓
              </kbd>
              <span>{t.commandPalette.hintNavigate}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
                Enter
              </kbd>
              <span>{t.commandPalette.hintJump}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
                Shift+Enter
              </kbd>
              <span>{t.commandPalette.hintOpen}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
                Alt+Enter
              </kbd>
              <span>{t.commandPalette.hintOpenArchive}</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 shrink-0">
            <kbd className="tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
              Esc
            </kbd>
            <span>{t.commandPalette.hintClose}</span>
          </span>
        </div>
      </div>
    </div>
  );
}


