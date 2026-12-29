'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  Clock,
  Loader2,
  Pin,
  RefreshCw,
  X,
} from 'lucide-react';
import type { DuplicateLinkInfo } from '@/lib/duplicate-highlight';
import { Folder, LinkItem, LinkStatus, TabGroupColor } from '@/lib/types';
import {
  getVisibleLinkTags,
  normalizeTagFilterKey,
} from '@/lib/tab-ui-helpers';
import { toHttpUrlOrEmpty } from '@/lib/kanban-rules';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useLinkStore } from '@/store/useLinkStore';
import { DuplicateJumpPopover } from '@/components/kanban/DuplicateJumpPopover';
import { LinkFavicon } from '@/components/kanban/LinkFavicon';
import { TabActionsMenu } from '@/components/kanban/TabActionsMenu';
import type { TabGroupStyleEntry } from '@/components/kanban/tab-group-styles';
import type { TabCardMetaPatch } from '@/components/kanban/TabCard';

export type ListSortMode =
  | 'pinned-newest'
  | 'newest'
  | 'oldest'
  | 'domain'
  | 'reading-time';

export interface BoardListViewProps {
  links: readonly LinkItem[];
  folders: readonly Folder[];
  groupStyles: Record<TabGroupColor, TabGroupStyleEntry>;
  duplicateMap: ReadonlyMap<string, DuplicateLinkInfo>;
  highlightedLinkId: string | null;
  selectedLinkIds: ReadonlySet<string>;
  isSelectionMode: boolean;
  activeTagFilter: string | null;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDeleteLink: (linkId: string) => void;
  onToggleSelectLink: (
    linkId: string,
    opts: {
      shiftKey: boolean;
      groupId: string;
      orderedIds?: readonly string[];
    }
  ) => void;
  onFilterByTag: (tag: string) => void;
  onEditLink?: (link: LinkItem) => void;
  onFocusFolder: (folderId: string) => void;
  onJumpToDuplicate: (peerLinkId: string, peerFolderId: string | null) => void;
  onCopyUrl: (url: string) => void;
  onOpenAndArchive: (link: LinkItem) => void;
  onClearFilters?: () => void;
  isFiltered: boolean;
}

const LIST_WINDOW_STEP = 60;

export const BoardListView = React.memo(function BoardListView({
  links,
  folders,
  groupStyles,
  duplicateMap,
  highlightedLinkId,
  selectedLinkIds,
  isSelectionMode,
  activeTagFilter,
  onUpdateLinkMeta,
  onDeleteLink,
  onToggleSelectLink,
  onFilterByTag,
  onEditLink,
  onFocusFolder,
  onJumpToDuplicate,
  onCopyUrl,
  onOpenAndArchive,
  onClearFilters,
  isFiltered,
}: BoardListViewProps) {
  const t = useLanguageStore((s) => s.t);
  const autoTranslateCjk = useLinkStore((s) => s.autoTranslateCjk);
  const refreshLinkMetadata = useLinkStore((s) => s.refreshLinkMetadata);
  const [sortMode, setSortMode] = useState<ListSortMode>('pinned-newest');
  const [visibleLimit, setVisibleLimit] = useState(LIST_WINDOW_STEP);
  const [refreshingLinkId, setRefreshingLinkId] = useState<string | null>(null);
  const refreshingLinkIdRef = useRef<string | null>(null);

  const handleRefreshMetadata = useCallback(
    async (targetId: string) => {
      if (refreshingLinkIdRef.current === targetId) return;
      refreshingLinkIdRef.current = targetId;
      setRefreshingLinkId(targetId);
      try {
        await refreshLinkMetadata(targetId, { bypassCache: true });
      } finally {
        if (refreshingLinkIdRef.current === targetId) {
          refreshingLinkIdRef.current = null;
        }
        setRefreshingLinkId((curr) => (curr === targetId ? null : curr));
      }
    },
    [refreshLinkMetadata]
  );

  const folderById = useMemo(
    () => new Map(folders.map((f) => [f.id, f])),
    [folders]
  );

  const sortedLinks = useMemo(() => {
    const list = links.slice();
    list.sort((a, b) => {
      if (sortMode === 'pinned-newest') {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
      }
      if (sortMode === 'oldest') {
        const ta = Date.parse(a.created_at || '') || 0;
        const tb = Date.parse(b.created_at || '') || 0;
        if (ta !== tb) return ta - tb;
        return a.id.localeCompare(b.id);
      }
      if (sortMode === 'domain') {
        const da = (a.domain || '').toLowerCase();
        const db = (b.domain || '').toLowerCase();
        if (da !== db) return da.localeCompare(db);
        return (a.title || '').localeCompare(b.title || '');
      }
      if (sortMode === 'reading-time') {
        const ra = a.reading_minutes > 0 ? a.reading_minutes : Number.MAX_SAFE_INTEGER;
        const rb = b.reading_minutes > 0 ? b.reading_minutes : Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
      }
      // default / tie-breaker: newest first
      const ta = Date.parse(a.created_at || '') || 0;
      const tb = Date.parse(b.created_at || '') || 0;
      if (ta !== tb) return tb - ta;
      return b.id.localeCompare(a.id);
    });
    return list;
  }, [links, sortMode]);

  const sortedLinkIds = useMemo(
    () => sortedLinks.map((item) => item.id),
    [sortedLinks]
  );

  const highlightedIdx = useMemo(() => {
    if (!highlightedLinkId) return -1;
    return sortedLinks.findIndex((item) => item.id === highlightedLinkId);
  }, [sortedLinks, highlightedLinkId]);

  const effectiveLimit =
    highlightedIdx >= visibleLimit ? highlightedIdx + 10 : visibleLimit;

  useEffect(() => {
    if (highlightedIdx >= visibleLimit) {
      setVisibleLimit(highlightedIdx + 10);
    }
  }, [highlightedIdx, visibleLimit]);

  const renderedLinks = sortedLinks.slice(0, effectiveLimit);
  const remaining = Math.max(0, sortedLinks.length - renderedLinks.length);
  const activeTagKey = normalizeTagFilterKey(activeTagFilter);

  if (sortedLinks.length === 0) {
    return (
      <div
        data-testid="board-list-view-empty"
        className="flex-1 min-h-0 flex items-center justify-center p-6"
      >
        <div className="max-w-md text-center space-y-3">
          <p className="tf-heading text-[var(--tf-text)]">
            {isFiltered ? t.filters.noMatchingTabs : t.board.emptyBoardTitle}
          </p>
          {isFiltered && onClearFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold bg-[var(--tf-danger)] text-[var(--tf-danger-fg)] hover:opacity-90 transition-opacity duration-150 ease-out tf-press whitespace-nowrap"
            >
              <X className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.filters.clearFilters}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="board-list-view"
      className="relative z-10 flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 lg:px-8 pt-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))]"
    >
      <div className="max-w-4xl mx-auto space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <span className="tf-text-sm font-medium text-[var(--tf-text-secondary)] tf-tabular">
            {t.sidebar.formatTabCount(sortedLinks.length)}
          </span>
          <label className="inline-flex items-center gap-1.5 tf-card-meta text-[var(--tf-text-muted)]">
            <ArrowUpDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.filters.listSortLabel}</span>
            <select
              data-testid="list-view-sort-select"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as ListSortMode)}
              className="min-h-[40px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] tf-card-meta font-medium"
            >
              <option value="pinned-newest">{t.filters.sortPinnedFirst}</option>
              <option value="newest">{t.filters.sortNewest}</option>
              <option value="oldest">{t.filters.sortOldest}</option>
              <option value="domain">{t.filters.sortDomain}</option>
              <option value="reading-time">{t.filters.sortReadingTime}</option>
            </select>
          </label>
        </div>

        <div className="space-y-1.5">
          {renderedLinks.map((link) => {
            const folder = link.folder_id
              ? folderById.get(link.folder_id) ?? null
              : null;
            const folderStyle = folder
              ? groupStyles[folder.color ?? 'blue'] ?? groupStyles.blue
              : null;
            const dupInfo = duplicateMap.get(link.id);
            const isSelected = selectedLinkIds.has(link.id);
            const isHighlighted = highlightedLinkId === link.id;
            const isReading = link.status === LinkStatus.READING;
            const isArchived = link.status === LinkStatus.ARCHIVED;
            const isBroken =
              link.scrape_status === 'degraded' &&
              typeof link.http_status === 'number' &&
              link.http_status >= 400;
            const isRefreshing = refreshingLinkId === link.id;
            const displayTitle = autoTranslateCjk
              ? link.title
              : link.original_title || link.title;
            const safeHref = toHttpUrlOrEmpty(link.url);
            const visibleTags = getVisibleLinkTags(link.tags).slice(0, 4);
            const readingText =
              link.video_duration ||
              (link.scrape_status === 'ok' && link.reading_minutes > 0
                ? t.board.readingEstimateLabel(link.reading_minutes)
                : null);

            return (
              <article
                key={link.id}
                id={`tab-link-card-${link.id}`}
                tabIndex={-1}
                data-testid={`list-link-row-${link.id}`}
                data-highlighted={isHighlighted ? 'true' : undefined}
                style={
                  dupInfo && !isHighlighted
                    ? {
                        borderLeftColor: dupInfo.cssVar,
                        borderLeftWidth: '3px',
                      }
                    : undefined
                }
                className={`group rounded-[var(--tf-radius-md)] border px-3 py-2.5 flex items-start sm:items-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--tf-accent)] focus-visible:outline-offset-1 ${
                  isHighlighted
                    ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                    : isSelected
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                    : 'border-[var(--tf-border)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)]'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    aria-label={t.bulk.selectCardAria(displayTitle)}
                    onClick={(e) =>
                      onToggleSelectLink(link.id, {
                        shiftKey: e.shiftKey,
                        groupId: '__list__',
                        orderedIds: sortedLinkIds,
                      })
                    }
                    className={`min-w-[44px] min-h-[44px] -ml-2 -my-1.5 md:min-w-6 md:min-h-6 md:w-6 md:h-6 md:ml-0 md:my-0.5 touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] shrink-0 ${
                      isSelected || isSelectionMode
                        ? 'opacity-100'
                        : 'opacity-100 md:opacity-40 md:group-hover:opacity-100'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-4 h-4 rounded-[var(--tf-radius-xs)] border inline-flex items-center justify-center ${
                        isSelected
                          ? 'bg-[var(--tf-accent)] border-[var(--tf-accent)] text-[var(--tf-accent-fg)]'
                          : 'border-[var(--tf-border-strong)] bg-[var(--tf-surface)] text-transparent'
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[2.75]" />
                    </span>
                  </button>

                  <span className="w-4 h-4 mt-1 shrink-0 flex items-center justify-center">
                    <LinkFavicon
                      favicon={link.favicon}
                      domain={link.domain}
                      url={link.url}
                      size={16}
                      className="w-4 h-4 rounded-[var(--tf-radius-xs)] object-contain"
                      globeClassName="w-3.5 h-3.5 text-[var(--tf-text-muted)]"
                    />
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start gap-1.5 flex-wrap">
                      {link.pinned && (
                        <Pin
                          className="w-3.5 h-3.5 mt-0.5 text-[var(--tf-accent)] shrink-0"
                          aria-label={t.board.pinnedBadge}
                        />
                      )}
                      <a
                        href={safeHref || undefined}
                        target={safeHref ? '_blank' : undefined}
                        rel={safeHref ? 'noopener noreferrer' : undefined}
                        className="tf-text-body font-semibold text-[var(--tf-text)] hover:text-[var(--tf-accent-text)] hover:underline break-words line-clamp-2"
                      >
                        {displayTitle}
                      </a>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 tf-card-meta text-[var(--tf-text-muted)]">
                      {folder && (
                        <button
                          type="button"
                          onClick={() => onFocusFolder(folder.id)}
                          className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-[var(--tf-radius-xs)] border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] font-medium"
                        >
                          <span
                            aria-hidden="true"
                            style={{ backgroundColor: folderStyle?.hex }}
                            className="w-2 h-2 rounded-full shrink-0"
                          />
                          <span className="max-w-[140px] truncate">
                            {folder.name}
                          </span>
                        </button>
                      )}
                      <span className="truncate max-w-[200px]">
                        {(link.domain || '').replace(/^www\./i, '')}
                      </span>
                      {readingText && (
                        <span className="inline-flex items-center gap-0.5 tf-tabular">
                          <Clock className="w-2.5 h-2.5" aria-hidden="true" />
                          {readingText}
                        </span>
                      )}
                      {isReading && (
                        <span className="px-1.5 py-[1px] rounded-full bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] font-semibold">
                          {t.filters.readingBadge}
                        </span>
                      )}
                      {isArchived && (
                        <span className="px-1.5 py-[1px] rounded-full bg-[var(--tf-surface)] border border-[var(--tf-border-control)] text-[var(--tf-text-muted)]">
                          {t.filters.archivedBadge}
                        </span>
                      )}
                      {isBroken && (
                        <button
                          type="button"
                          data-testid={`list-broken-badge-${link.id}`}
                          disabled={isRefreshing}
                          onClick={() => {
                            void handleRefreshMetadata(link.id);
                          }}
                          aria-label={t.board.retryMetadataAria(displayTitle)}
                          title={t.board.retryMetadataTitle}
                          className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] font-semibold hover:opacity-90 transition-opacity disabled:opacity-60"
                        >
                          {isRefreshing ? (
                            <Loader2
                              className="w-2.5 h-2.5 animate-spin shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertCircle
                              className="w-2.5 h-2.5 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span>{t.board.brokenBadge(link.http_status!)}</span>
                          {!isRefreshing && (
                            <RefreshCw
                              className="w-2.5 h-2.5 opacity-80 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      )}
                      {dupInfo && (
                        <DuplicateJumpPopover
                          info={dupInfo}
                          linkId={link.id}
                          onJumpToLink={onJumpToDuplicate}
                        />
                      )}
                      {visibleTags.map((tag) => {
                        const isTagActive =
                          Boolean(activeTagKey) &&
                          tag.toLowerCase() === activeTagKey;
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => onFilterByTag(tag)}
                            className={`px-1.5 py-[1px] rounded-[var(--tf-radius-xs)] border font-medium ${
                              isTagActive
                                ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                                : 'border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                            }`}
                          >
                            #{tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Single compact ⋯ dropdown menu for all tab actions */}
                <div className="flex items-center shrink-0">
                  <TabActionsMenu
                    link={link}
                    displayTitle={displayTitle}
                    safeHref={safeHref}
                    triggerTestId={`list-card-more-btn-${link.id}`}
                    triggerClassName="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:mr-0 md:my-0 touch:min-w-[44px] touch:min-h-[44px] touch:-mr-2 touch:-my-1.5 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] shrink-0 transition-colors duration-150 ease-out tf-press text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] data-[open=true]:text-[var(--tf-text)] data-[open=true]:bg-[var(--tf-surface)]"
                    iconClassName="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4"
                    onUpdateLinkMeta={onUpdateLinkMeta}
                    onDelete={onDeleteLink}
                    onEditLink={onEditLink}
                    onCopyUrl={onCopyUrl}
                    onOpenAndArchive={onOpenAndArchive}
                    isRefreshingMetadata={isRefreshing}
                    onRefreshMetadata={handleRefreshMetadata}
                  />
                </div>
              </article>
            );
          })}
        </div>

        {remaining > 0 && (
          <div className="pt-2 flex justify-center">
            <button
              type="button"
              onClick={() =>
                setVisibleLimit(
                  (prev) => Math.max(prev, effectiveLimit) + LIST_WINDOW_STEP
                )
              }
              className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-4 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium text-[var(--tf-text)] tf-press"
            >
              {t.lane.showMoreTabs(remaining)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
