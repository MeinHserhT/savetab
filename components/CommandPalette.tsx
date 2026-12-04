'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  FileCode2,
  FileJson2,
  Folder as FolderIcon,
  Globe,
  Image as ImageIcon,
  Search,
  X,
} from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import { toHttpUrlOrEmpty } from '@/lib/kanban-rules';
import { formatFaviconUrl, scrollToBoardColumn } from '@/lib/tab-group-drop';
import {
  normalizeSearchText,
  SearchFolderHit,
  SearchLinkHit,
  searchWorkspace,
} from '@/lib/workspace-search';
import {
  buildExportFilename,
  serializeWorkspaceToBookmarksHtml,
  serializeWorkspaceToJson,
  triggerBrowserDownload,
} from '@/lib/workspace-export';

const FOCUSABLE_SELECTOR =
  'a[href]:not([tabindex="-1"]), button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: (restoreFocus?: boolean) => void;
  onOpenBackgroundModal?: () => void;
}

interface PaletteActionItem {
  kind: 'action';
  id: 'export-bookmarks' | 'export-json' | 'customize-background';
  label: string;
  description: string;
  keywords: string;
}

type PaletteItem = SearchFolderHit | SearchLinkHit | PaletteActionItem;

export function CommandPalette({
  isOpen,
  onClose,
  onOpenBackgroundModal,
}: CommandPaletteProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const highlightLink = useLinkStore((s) => s.highlightLink);
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const { mode } = useThemeStore();
  const { t } = useLanguageStore();
  const groupStyles = getTabGroupStyles(mode);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedFavicons, setFailedFavicons] = useState<Set<string>>(() => new Set());

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const keyboardNavRef = useRef(false);

  const closeAndRestoreFocus = useCallback(() => {
    onClose(true);
  }, [onClose]);

  const closeWithoutRestore = useCallback(() => {
    onClose(false);
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAndRestoreFocus();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement;
      const isInsideFocusable =
        activeEl instanceof HTMLElement && focusables.includes(activeEl);
      if (!isInsideFocusable) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && activeEl === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isOpen, closeAndRestoreFocus]);

  const hasWorkspaceData = links.length > 0 || folders.length > 0;

  const searchResult = useMemo(
    () =>
      searchWorkspace(query, links, folders, {
        maxLinks: 50,
        maxFolders: 8,
        colorLabels: t.board.colors,
      }),
    [query, links, folders, t.board.colors]
  );

  const exportActions = useMemo<PaletteActionItem[]>(() => {
    const allActions: PaletteActionItem[] = [];
    if (onOpenBackgroundModal) {
      allActions.push({
        kind: 'action',
        id: 'customize-background',
        label: t.background.commandLabel,
        description: t.background.commandDesc,
        keywords: normalizeSearchText(
          `background wallpaper backdrop theme video mp4 webm gif hinh nen anh nen anh dong tuy chinh nen ${t.background.commandLabel} ${t.background.commandDesc}`
        ),
      });
    }
    if (hasWorkspaceData) {
      allActions.push(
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
        }
      );
    }
    const normQuery = normalizeSearchText(query);
    if (!normQuery) return allActions;
    const tokens = normQuery.split(/\s+/).filter(Boolean);
    return allActions.filter((action) =>
      tokens.every((token) => action.keywords.includes(token))
    );
  }, [hasWorkspaceData, onOpenBackgroundModal, query, t.background, t.exportWorkspace]);

  const flatItems = useMemo<PaletteItem[]>(
    () => [...searchResult.folders, ...searchResult.links, ...exportActions],
    [searchResult.folders, searchResult.links, exportActions]
  );

  const clampedActiveIndex =
    flatItems.length === 0 ? -1 : Math.min(activeIndex, flatItems.length - 1);

  const getOptionId = (item: PaletteItem): string => {
    if (item.kind === 'folder') return `command-palette-opt-folder-${item.folder.id}`;
    if (item.kind === 'link') return `command-palette-opt-link-${item.link.id}`;
    return `command-palette-opt-action-${item.id}`;
  };

  const activeItem =
    clampedActiveIndex >= 0 ? flatItems[clampedActiveIndex] ?? null : null;
  const activeOptionId = activeItem ? getOptionId(activeItem) : undefined;

  useEffect(() => {
    if (!isOpen || !keyboardNavRef.current || !activeOptionId) return;
    keyboardNavRef.current = false;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, activeOptionId, clampedActiveIndex]);

  const runExport = useCallback(
    (kind: 'export-bookmarks' | 'export-json') => {
      const ok =
        kind === 'export-bookmarks'
          ? triggerBrowserDownload(
              serializeWorkspaceToBookmarksHtml(folders, links),
              buildExportFilename('bookmarks'),
              'text/html;charset=utf-8'
            )
          : triggerBrowserDownload(
              serializeWorkspaceToJson(folders, links),
              buildExportFilename('json'),
              'application/json;charset=utf-8'
            );
      if (!ok) {
        useLinkStore.setState({ errorMessage: t.exportWorkspace.exportFailed });
      }
      closeAndRestoreFocus();
    },
    [folders, links, t.exportWorkspace.exportFailed, closeAndRestoreFocus]
  );

  const activateItem = useCallback(
    (item: PaletteItem, openInNewTab: boolean) => {
      if (item.kind === 'link') {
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

      if (item.id === 'customize-background') {
        closeWithoutRestore();
        onOpenBackgroundModal?.();
        return;
      }

      runExport(item.id);
    },
    [
      closeAndRestoreFocus,
      closeWithoutRestore,
      highlightLink,
      updateFolder,
      setActiveFolderId,
      onOpenBackgroundModal,
      runExport,
    ]
  );

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;

    if (e.key === 'ArrowDown') {
      if (flatItems.length === 0) return;
      e.preventDefault();
      keyboardNavRef.current = true;
      setActiveIndex((clampedActiveIndex + 1) % flatItems.length);
      return;
    }

    if (e.key === 'ArrowUp') {
      if (flatItems.length === 0) return;
      e.preventDefault();
      keyboardNavRef.current = true;
      setActiveIndex((clampedActiveIndex - 1 + flatItems.length) % flatItems.length);
      return;
    }

    if (e.key === 'Enter' && activeItem) {
      e.preventDefault();
      const openExternal = e.shiftKey || e.metaKey || e.ctrlKey;
      activateItem(activeItem, openExternal);
    }
  };

  if (!isOpen) return null;

  const trimmedQuery = query.trim();
  const folderOffset = 0;
  const linkOffset = searchResult.folders.length;
  const actionOffset = searchResult.folders.length + searchResult.links.length;
  const totalVisibleMatches =
    searchResult.folders.length + searchResult.links.length + exportActions.length;
  const totalAllMatches =
    searchResult.totalMatchedFolders +
    searchResult.totalMatchedLinks +
    exportActions.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="command-palette-title"
      data-testid="command-palette-dialog"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeAndRestoreFocus();
        }
      }}
      className="fixed inset-0 z-[60] flex items-start justify-center px-3 sm:px-4 pt-[6vh] sm:pt-[12vh] bg-[var(--tf-scrim)] tf-fade-in"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-xl max-h-[82dvh] flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden tf-pop-in origin-top"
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
            aria-expanded={flatItems.length > 0}
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder={t.commandPalette.inputPlaceholder}
            className="flex-1 min-w-0 min-h-[44px] md:min-h-[34px] px-1.5 py-1 rounded-[var(--tf-radius-sm)] bg-transparent tf-text-body text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)]"
          />
          {query.length > 0 && (
            <button
              type="button"
              data-testid="command-palette-clear"
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label={t.commandPalette.clearSearchAria}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={closeAndRestoreFocus}
            aria-label={t.commandPalette.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-8 px-2.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] tf-text-sm tf-tabular font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press shrink-0"
          >
            Esc
          </button>
        </div>

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {trimmedQuery
            ? flatItems.length === 0
              ? t.commandPalette.noResultsTitle(trimmedQuery)
              : t.commandPalette.resultsSummary(totalVisibleMatches, totalAllMatches)
            : ''}
        </div>

        <div
          id="command-palette-listbox"
          role="listbox"
          aria-label={t.commandPalette.resultsAria}
          className="flex-1 min-h-0 overflow-y-auto p-2 space-y-3"
        >
          {!hasWorkspaceData && flatItems.length === 0 && !trimmedQuery ? (
            <div
              data-testid="command-palette-empty-workspace"
              className="px-4 py-10 text-center space-y-2"
            >
              <p className="tf-heading text-[var(--tf-text)]">
                {t.commandPalette.emptyWorkspaceTitle}
              </p>
              <p className="tf-text-sm text-[var(--tf-text-muted)] max-w-sm mx-auto">
                {t.commandPalette.emptyWorkspaceDesc}
              </p>
            </div>
          ) : flatItems.length === 0 ? (
            <div
              data-testid="command-palette-no-results"
              className="px-4 py-10 text-center space-y-3"
            >
              <div className="space-y-1.5">
                <p className="tf-heading text-[var(--tf-text)]">
                  {t.commandPalette.noResultsTitle(trimmedQuery)}
                </p>
                <p className="tf-text-sm text-[var(--tf-text-muted)] max-w-sm mx-auto">
                  {t.commandPalette.noResultsDesc}
                </p>
              </div>
              <button
                type="button"
                data-testid="command-palette-reset-btn"
                onClick={() => {
                  setQuery('');
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[36px] px-4 py-2 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
              >
                {t.commandPalette.resetSearchBtn}
              </button>
            </div>
          ) : (
            <>
              {!hasWorkspaceData && !trimmedQuery && (
                <div
                  data-testid="command-palette-empty-workspace"
                  className="px-4 py-6 text-center space-y-1.5"
                >
                  <p className="tf-heading text-[var(--tf-text)]">
                    {t.commandPalette.emptyWorkspaceTitle}
                  </p>
                  <p className="tf-text-sm text-[var(--tf-text-muted)] max-w-sm mx-auto">
                    {t.commandPalette.emptyWorkspaceDesc}
                  </p>
                </div>
              )}
              {searchResult.folders.length > 0 && (
                <div
                  role="group"
                  aria-labelledby="command-palette-section-groups"
                  className="space-y-0.5"
                >
                  <div
                    id="command-palette-section-groups"
                    role="presentation"
                    className="px-2.5 py-1 tf-text-sm font-semibold text-[var(--tf-text-muted)]"
                  >
                    {t.commandPalette.sectionGroups}
                  </div>
                  {searchResult.folders.map((hit, idx) => {
                    const flatIdx = folderOffset + idx;
                    const isActive = flatIdx === clampedActiveIndex;
                    const optionId = getOptionId(hit);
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
                          if (activeIndex !== flatIdx) setActiveIndex(flatIdx);
                        }}
                        onClick={() => activateItem(hit, false)}
                        className={`flex items-center justify-between gap-2.5 min-h-[44px] md:min-h-0 px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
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
                          <FolderIcon
                            className={`w-4 h-4 shrink-0 ${
                              isActive
                                ? 'text-[var(--tf-text)]'
                                : 'text-[var(--tf-text-muted)]'
                            }`}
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
                    searchResult.folders.length > 0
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
                  {searchResult.links.map((hit, idx) => {
                    const flatIdx = linkOffset + idx;
                    const isActive = flatIdx === clampedActiveIndex;
                    const optionId = getOptionId(hit);
                    const safeUrl = toHttpUrlOrEmpty(hit.link.url);
                    const displayTitle =
                      hit.link.title?.trim() || hit.cleanDomain || hit.link.url;
                    const faviconUrl = formatFaviconUrl(
                      hit.link.favicon,
                      hit.link.domain
                    );
                    const showFavicon =
                      Boolean(faviconUrl) && !failedFavicons.has(hit.link.id);
                    const folderDot =
                      typeof hit.folderColor === 'string' &&
                      Object.prototype.hasOwnProperty.call(
                        groupStyles,
                        hit.folderColor
                      )
                        ? groupStyles[hit.folderColor].dot
                        : null;

                    return (
                      <div
                        key={hit.link.id}
                        role="presentation"
                        onMouseMove={() => {
                          if (activeIndex !== flatIdx) setActiveIndex(flatIdx);
                        }}
                        className={`group flex items-center justify-between gap-1.5 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                          isActive
                            ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                            : 'border-l-transparent text-[var(--tf-text-secondary)] hover:bg-[var(--tf-surface)]'
                        }`}
                      >
                        <div
                          id={optionId}
                          role="option"
                          aria-selected={isActive}
                          data-testid={`command-palette-link-${hit.link.id}`}
                          onClick={() => activateItem(hit, false)}
                          className="flex items-center gap-2.5 min-w-0 min-h-[44px] md:min-h-0 flex-1 px-2.5 py-2"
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
                                setFailedFavicons((prev) => {
                                  if (prev.has(hit.link.id)) return prev;
                                  const next = new Set(prev);
                                  next.add(hit.link.id);
                                  return next;
                                });
                              }}
                              className="w-4 h-4 rounded-[2px] object-contain shrink-0"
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
                            <p className="tf-text-body font-medium text-[var(--tf-text)] truncate">
                              {displayTitle}
                            </p>
                            <div
                              className={`flex items-center gap-1.5 tf-text-sm truncate ${
                                isActive
                                  ? 'text-[var(--tf-text-secondary)]'
                                  : 'text-[var(--tf-text-muted)]'
                              }`}
                            >
                              <span className="truncate">
                                {hit.channelName || hit.cleanDomain}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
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
                              {hit.matchedTag && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[var(--tf-accent-text)] font-medium shrink-0">
                                    #{hit.matchedTag}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            tabIndex={-1}
                            onClick={(e) => {
                              e.stopPropagation();
                              closeWithoutRestore();
                            }}
                            aria-label={t.commandPalette.openExternalAria(displayTitle)}
                            title={t.commandPalette.openExternalTitle}
                            className={`mr-1 inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 rounded-[var(--tf-radius-sm)] ${
                              isActive
                                ? 'text-[var(--tf-text-secondary)]'
                                : 'text-[var(--tf-text-muted)]'
                            } hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 shrink-0`}
                          >
                            <ExternalLink className="w-4 h-4" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {exportActions.length > 0 && (
                <div
                  role="group"
                  aria-labelledby="command-palette-section-actions"
                  className="space-y-0.5 pt-2 border-t border-[var(--tf-border)]"
                >
                  <div
                    id="command-palette-section-actions"
                    role="presentation"
                    className="px-2.5 py-1 tf-text-sm font-semibold text-[var(--tf-text-muted)]"
                  >
                    {t.commandPalette.sectionActions}
                  </div>
                  {exportActions.map((action, idx) => {
                    const flatIdx = actionOffset + idx;
                    const isActive = flatIdx === clampedActiveIndex;
                    const optionId = getOptionId(action);

                    return (
                      <div
                        key={action.id}
                        id={optionId}
                        role="option"
                        aria-selected={isActive}
                        data-testid={`command-palette-action-${action.id}`}
                        onMouseMove={() => {
                          if (activeIndex !== flatIdx) setActiveIndex(flatIdx);
                        }}
                        onClick={() => activateItem(action, false)}
                        className={`flex items-center justify-between gap-2.5 min-h-[44px] md:min-h-0 px-2.5 py-2 rounded-[var(--tf-radius-md)] border-l-2 transition-colors duration-150 ${
                          isActive
                            ? 'border-l-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                            : 'border-l-transparent text-[var(--tf-text-secondary)] hover:bg-[var(--tf-surface)]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {action.id === 'customize-background' ? (
                            <ImageIcon
                              className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : action.id === 'export-bookmarks' ? (
                            <FileCode2
                              className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <FileJson2
                              className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                              aria-hidden="true"
                            />
                          )}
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
                        {action.id !== 'customize-background' && (
                          <Download
                            className={`w-4 h-4 shrink-0 ${
                              isActive
                                ? 'text-[var(--tf-text)]'
                                : 'text-[var(--tf-text-muted)]'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <div className="hidden sm:flex shrink-0 items-center justify-between gap-3 px-4 py-2.5 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] tf-text-sm text-[var(--tf-text-muted)]">
          <div className="flex items-center gap-3.5">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="tf-text-sm tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
                ↑↓
              </kbd>
              <span>{t.commandPalette.hintNavigate}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="tf-text-sm tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
                Enter
              </kbd>
              <span>{t.commandPalette.hintJump}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="tf-text-sm tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
                Shift+Enter
              </kbd>
              <span>{t.commandPalette.hintOpen}</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="tf-text-sm tf-tabular font-medium px-1.5 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]">
              Esc
            </kbd>
            <span>{t.commandPalette.hintClose}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

