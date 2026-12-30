'use client';

import React from 'react';
import {
  AlertCircle,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronRight,
  Clock,
  Copy,
  Columns3,
  Eye,
  List,
  Loader2,
  Pin,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {
  getVisibleStatusFilters,
  type BoardStatusFilter,
  type BoardTagFilterMode,
} from '@/lib/tab-ui-helpers';
import type { Folder, WorkspaceViewMode } from '@/lib/types';
import type { EnrichmentProgress } from '@/store/link-store-enrichment';
import type { HygieneStudioTab } from '@/components/HygieneStudioModal';
import { useLanguageStore } from '@/store/useLanguageStore';

export type BoardFacetFilter =
  | 'pinned'
  | 'stale30'
  | 'stale90'
  | 'broken'
  | 'duplicates';

export interface BoardFilterBarProps {
  viewMode: WorkspaceViewMode;
  onViewModeChange: (mode: WorkspaceViewMode) => void;
  statusFilter: BoardStatusFilter;
  onStatusFilterChange: (status: BoardStatusFilter) => void;
  statusCounts: {
    active: number;
    unread: number;
    reading: number;
    archived: number;
  };
  archivedBadgeCount: number;
  activeFacets: ReadonlySet<BoardFacetFilter>;
  onToggleFacet: (facet: BoardFacetFilter) => void;
  facetCounts: {
    pinned: number;
    stale30: number;
    stale90: number;
    broken: number;
    duplicates: number;
  };
  activeTags: readonly string[];
  tagFilterMode: BoardTagFilterMode;
  onRemoveTagFilter: (tag: string) => void;
  onToggleTagFilterMode: () => void;
  isTagExplorerOpen: boolean;
  onToggleTagExplorer: () => void;
  tagCount: number;
  isAnyFilterActive: boolean;
  onClearAllFilters: () => void;
  focusBreadcrumb: Folder[];
  onSelectFocusFolder: (folderId: string | null) => void;
  hiddenEmptyLaneCount: number;
  showEmptyLanesOverride: boolean;
  onToggleShowEmptyLanes: () => void;
  hasFolders: boolean;
  allFoldersCollapsed: boolean;
  onToggleCollapseAll: () => void;
  enrichmentProgress: EnrichmentProgress | null;
  onCancelEnrichment: () => void;
  onOpenHygieneStudio?: (tab?: HygieneStudioTab) => void;
}

export const BoardFilterBar = React.memo(function BoardFilterBar({
  viewMode,
  onViewModeChange,
  statusFilter,
  onStatusFilterChange,
  statusCounts,
  archivedBadgeCount,
  activeFacets,
  onToggleFacet,
  facetCounts,
  activeTags,
  tagFilterMode,
  onRemoveTagFilter,
  onToggleTagFilterMode,
  isTagExplorerOpen,
  onToggleTagExplorer,
  tagCount,
  isAnyFilterActive,
  onClearAllFilters,
  focusBreadcrumb,
  onSelectFocusFolder,
  hiddenEmptyLaneCount,
  showEmptyLanesOverride,
  onToggleShowEmptyLanes,
  hasFolders,
  allFoldersCollapsed,
  onToggleCollapseAll,
  enrichmentProgress,
  onCancelEnrichment,
  onOpenHygieneStudio,
}: BoardFilterBarProps) {
  const t = useLanguageStore((s) => s.t);
  const isStale30 = activeFacets.has('stale30');
  const isStale90 = activeFacets.has('stale90');
  const visibleStatusFilters = getVisibleStatusFilters(
    statusCounts,
    archivedBadgeCount,
    statusFilter
  );
  const statusFilterMeta: Record<
    BoardStatusFilter,
    { label: string; count: number }
  > = {
    active: { label: t.filters.filterAll, count: statusCounts.active },
    unread: { label: t.filters.filterUnread, count: statusCounts.unread },
    reading: { label: t.filters.filterReading, count: statusCounts.reading },
    archived: { label: t.filters.filterArchived, count: archivedBadgeCount },
  };

  return (
    <div
      role="region"
      aria-label={t.filters.barAria}
      data-testid="board-filter-bar"
      className="tf-filter-bar relative z-10 shrink-0 flex flex-wrap items-center gap-1.5"
    >
      {focusBreadcrumb.length > 0 && (
        <nav
          aria-label={t.board.focusBreadcrumbAll}
          data-testid="focus-folder-breadcrumb"
          className="inline-flex items-center gap-0.5 mr-1 px-2 py-0.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-accent)]/40 bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-card-meta font-semibold max-w-full overflow-x-auto"
        >
          <button
            type="button"
            data-testid="focus-breadcrumb-all-btn"
            onClick={() => onSelectFocusFolder(null)}
            aria-label={t.board.exitFocusAria}
            className="min-h-[44px] md:min-h-[26px] touch:min-h-[44px] px-1.5 md:px-1 touch:px-1.5 rounded-[var(--tf-radius-xs)] hover:underline whitespace-nowrap shrink-0"
          >
            {t.board.focusBreadcrumbAll}
          </button>
          {focusBreadcrumb.map((crumb, idx) => {
            const isLast = idx === focusBreadcrumb.length - 1;
            return (
              <React.Fragment key={crumb.id}>
                <ChevronRight className="w-3 h-3 opacity-70 shrink-0" aria-hidden="true" />
                {isLast ? (
                  <span className="px-1 truncate max-w-[160px] text-[var(--tf-text)]">
                    {crumb.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectFocusFolder(crumb.id)}
                    className="min-h-[44px] md:min-h-[26px] touch:min-h-[44px] px-1.5 md:px-1 touch:px-1.5 rounded-[var(--tf-radius-xs)] hover:underline truncate max-w-[140px]"
                  >
                    {crumb.name}
                  </button>
                )}
              </React.Fragment>
            );
          })}
          <button
            type="button"
            onClick={() => onSelectFocusFolder(null)}
            aria-label={t.board.exitFocusAria}
            title={t.board.exitFocusAria}
            className="ml-0.5 inline-flex items-center justify-center min-w-[44px] min-h-[44px] -mr-2 md:min-w-0 md:min-h-0 md:w-5 md:h-5 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-mr-2 rounded-full hover:bg-[var(--tf-accent)]/20 transition-colors shrink-0"
          >
            <X className="w-3 h-3" aria-hidden="true" />
          </button>
        </nav>
      )}

      {/* View Mode Switcher: Kanban vs Reading List */}
      <div
        role="group"
        aria-label={t.board.viewModeAria}
        data-testid="board-view-mode-switch"
        className="inline-flex items-center p-0.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] shrink-0"
      >
        <button
          type="button"
          data-testid="view-mode-kanban-btn"
          aria-pressed={viewMode === 'kanban'}
          onClick={() => onViewModeChange('kanban')}
          title={t.board.viewKanban}
          className={`inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[26px] touch:min-w-[44px] touch:min-h-[44px] px-2 rounded-[var(--tf-radius-sm)] tf-card-meta font-semibold transition-colors ${
            viewMode === 'kanban'
              ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)] shadow-xs'
              : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)]'
          }`}
        >
          <Columns3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{t.board.viewKanban}</span>
        </button>
        <button
          type="button"
          data-testid="view-mode-list-btn"
          aria-pressed={viewMode === 'list'}
          onClick={() => onViewModeChange('list')}
          title={t.board.viewList}
          className={`inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[26px] touch:min-w-[44px] touch:min-h-[44px] px-2 rounded-[var(--tf-radius-sm)] tf-card-meta font-semibold transition-colors ${
            viewMode === 'list'
              ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)] shadow-xs'
              : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)]'
          }`}
        >
          <List className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{t.board.viewList}</span>
        </button>
      </div>

      {/* Status filter pills */}
      {visibleStatusFilters.map((key) => {
        const item = statusFilterMeta[key];
        const isActive = statusFilter === key;
        return (
          <button
            key={key}
            type="button"
            data-testid={`filter-status-${key}`}
            data-active={isActive ? 'true' : undefined}
            aria-pressed={isActive}
            onClick={() => onStatusFilterChange(key)}
            className="tf-filter-chip"
          >
            <span>{item.label}</span>
            <span className="tf-tabular opacity-80">{item.count}</span>
          </button>
        );
      })}

      {/* Quick triage facet pills */}
      {facetCounts.pinned > 0 || activeFacets.has('pinned') ? (
        <button
          type="button"
          data-testid="filter-facet-pinned"
          data-active={activeFacets.has('pinned') ? 'true' : undefined}
          aria-pressed={activeFacets.has('pinned')}
          onClick={() => onToggleFacet('pinned')}
          className="tf-filter-chip"
        >
          <Pin className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{t.filters.filterPinned}</span>
          <span className="tf-tabular opacity-80">{facetCounts.pinned}</span>
        </button>
      ) : null}

      {facetCounts.stale30 > 0 || isStale30 || isStale90 ? (
        <button
          type="button"
          data-testid="filter-facet-stale"
          data-active={isStale30 || isStale90 ? 'true' : undefined}
          aria-pressed={isStale30 || isStale90}
          onClick={() => {
            if (!isStale30 && !isStale90) {
              onToggleFacet('stale30');
            } else if (isStale30 && facetCounts.stale90 > 0) {
              onToggleFacet('stale90');
            } else {
              onToggleFacet(isStale90 ? 'stale90' : 'stale30');
            }
          }}
          className="tf-filter-chip"
        >
          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>
            {isStale90 ? t.filters.filterStale90 : t.filters.filterStale30}
          </span>
          <span className="tf-tabular opacity-80">
            {isStale90 ? facetCounts.stale90 : facetCounts.stale30}
          </span>
        </button>
      ) : null}

      {facetCounts.broken > 0 || activeFacets.has('broken') ? (
        <button
          type="button"
          data-testid="filter-facet-broken"
          data-active={activeFacets.has('broken') ? 'true' : undefined}
          aria-pressed={activeFacets.has('broken')}
          onClick={() => onToggleFacet('broken')}
          className="tf-filter-chip"
        >
          <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{t.filters.filterBroken}</span>
          <span className="tf-tabular opacity-80">{facetCounts.broken}</span>
        </button>
      ) : null}

      {facetCounts.duplicates > 0 || activeFacets.has('duplicates') ? (
        <button
          type="button"
          data-testid="filter-facet-duplicates"
          data-active={activeFacets.has('duplicates') ? 'true' : undefined}
          aria-pressed={activeFacets.has('duplicates')}
          onClick={() => onToggleFacet('duplicates')}
          className="tf-filter-chip"
        >
          <Copy className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{t.filters.filterDuplicates}</span>
          <span className="tf-tabular opacity-80">
            {facetCounts.duplicates}
          </span>
        </button>
      ) : null}

      {tagCount > 0 && (
        <button
          type="button"
          data-testid="tag-explorer-toggle-btn"
          data-active={isTagExplorerOpen ? 'true' : undefined}
          aria-pressed={isTagExplorerOpen}
          aria-label={t.filters.tagsExplorerAria}
          onClick={onToggleTagExplorer}
          className="tf-filter-chip"
        >
          <Tag className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{t.filters.tagsExplorerBtn}</span>
          <span className="tf-tabular opacity-80">{tagCount}</span>
        </button>
      )}

      {activeTags.length > 1 && (
        <button
          type="button"
          data-testid="board-tag-mode-toggle"
          onClick={onToggleTagFilterMode}
          aria-label={t.filters.tagModeAria}
          title={t.filters.tagModeAria}
          className="tf-filter-chip"
        >
          <span>
            {tagFilterMode === 'any'
              ? t.filters.tagModeAny
              : t.filters.tagModeAll}
          </span>
        </button>
      )}

      {activeTags.map((tag) => (
        <button
          key={tag.toLowerCase()}
          type="button"
          data-testid={`active-tag-filter-chip-${tag.toLowerCase()}`}
          data-active="true"
          aria-label={t.filters.removeTagFilterAria(tag)}
          title={t.filters.removeTagFilterAria(tag)}
          onClick={() => onRemoveTagFilter(tag)}
          className="tf-filter-chip"
        >
          <Tag className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="max-w-[140px] truncate">
            {t.filters.activeTagFilter(tag)}
          </span>
          <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>
      ))}

      {isAnyFilterActive && (
        <button
          type="button"
          data-testid="clear-filters-btn"
          onClick={onClearAllFilters}
          className="tf-filter-chip tf-btn-danger-soft"
        >
          <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.filters.clearFilters}</span>
        </button>
      )}

      {/* Right-aligned utilities: Hygiene Studio, Hidden empty lanes toggle, Collapse/Expand All, Enrichment progress */}
      <div className="ml-auto flex items-center gap-1.5 shrink-0">
        {onOpenHygieneStudio && (
          <button
            type="button"
            data-testid="board-hygiene-studio-btn"
            onClick={() =>
              onOpenHygieneStudio(
                activeFacets.has('duplicates')
                  ? 'duplicates'
                  : activeFacets.has('broken')
                  ? 'health'
                  : facetCounts.duplicates > 0 && facetCounts.broken === 0
                  ? 'duplicates'
                  : 'health'
              )
            }
            aria-label={t.filters.hygieneBtnAria}
            title={t.filters.hygieneBtnAria}
            className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] px-2 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-card-meta font-medium transition-colors tf-press whitespace-nowrap"
          >
            <Sparkles
              className="w-3.5 h-3.5 text-[var(--tf-accent-text)] shrink-0"
              aria-hidden="true"
            />
            <span className="hidden lg:inline">{t.filters.hygieneBtn}</span>
            {facetCounts.broken + facetCounts.duplicates > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-tabular font-semibold">
                {facetCounts.broken + facetCounts.duplicates}
              </span>
            )}
          </button>
        )}

        {viewMode === 'kanban' && hiddenEmptyLaneCount > 0 && (
          <button
            type="button"
            data-testid="show-hidden-lanes-btn"
            aria-pressed={showEmptyLanesOverride}
            onClick={onToggleShowEmptyLanes}
            className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-full border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-card-meta font-medium whitespace-nowrap"
          >
            <Eye className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>
              {showEmptyLanesOverride
                ? t.board.hideEmptyLanesBtn
                : `${t.board.hiddenEmptyLanesNotice(hiddenEmptyLaneCount)} · ${t.board.showAllLanesBtn}`}
            </span>
          </button>
        )}

        {viewMode === 'kanban' && hasFolders && (
          <button
            type="button"
            data-testid="collapse-expand-all-btn"
            onClick={onToggleCollapseAll}
            title={
              allFoldersCollapsed
                ? t.board.expandAllLanes
                : t.board.collapseAllLanes
            }
            aria-label={
              allFoldersCollapsed
                ? t.board.expandAllLanes
                : t.board.collapseAllLanes
            }
            className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] px-2 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-card-meta font-medium transition-colors tf-press whitespace-nowrap"
          >
            {allFoldersCollapsed ? (
              <ChevronsUpDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronsDownUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="hidden lg:inline">
              {allFoldersCollapsed
                ? t.board.expandAllLanes
                : t.board.collapseAllLanes}
            </span>
          </button>
        )}

        {enrichmentProgress && enrichmentProgress.total > 0 && (
          <div
            role="status"
            aria-live="polite"
            data-testid="enrichment-progress-pill"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--tf-border-control)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] tf-card-meta font-medium shrink-0"
          >
            <Loader2
              className="w-3 h-3 animate-spin text-[var(--tf-accent)] shrink-0"
              aria-hidden="true"
            />
            <span className="tf-tabular">
              {t.board.enrichingProgress(
                enrichmentProgress.done,
                enrichmentProgress.total
              )}
            </span>
            <button
              type="button"
              data-testid="cancel-enrichment-btn"
              onClick={onCancelEnrichment}
              aria-label={t.board.cancelEnrichingAria}
              title={t.board.cancelEnrichingAria}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -my-2.5 -mr-2.5 md:min-w-0 md:min-h-0 md:w-5 md:h-5 md:my-0 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-2.5 touch:-mr-2.5 rounded-full text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors"
            >
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
