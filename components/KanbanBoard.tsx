'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ClipboardPaste,
  FolderPlus,
  Globe,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import { useLinkStore } from '@/store/useLinkStore';
import { useEnrichmentStore } from '@/store/link-store-enrichment';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useUndoStore } from '@/store/link-store-undo';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import {
  resolveActiveBackgroundSrc,
  useBackgroundStore,
} from '@/store/useBackgroundStore';
import { getLaneTransparencyCssVars } from '@/lib/background-presets';
import {
  useWorkspaceDndActive,
  useWorkspaceDndGetActiveLinkId,
} from '@/components/WorkspaceDndProvider';
import { WorkspaceBackgroundLayer } from '@/components/WorkspaceBackgroundLayer';
import {
  buildFolderTreeIndex,
  clusterGroupLinksBySource,
  getDescendantFolderIds,
  getFolderAncestors,
  sanitizeFolderNameInput,
  sanitizeLinkTags,
  sortGroupLinks,
  toHttpUrlOrEmpty,
} from '@/lib/kanban-rules';
import {
  computeDuplicateHighlightMap,
  DuplicateLinkInfo,
} from '@/lib/duplicate-highlight';
import { collectAvailableTags } from '@/lib/workspace-search';
import {
  Folder,
  FolderSortMode,
  LinkItem,
  LinkStatus,
  TabGroupColor,
} from '@/lib/types';
import type { ParsedTabGroupDrop } from '@/lib/tab-group-drop';
import {
  BoardStatusFilter,
  type BoardTagFilterMode,
  copyTextToClipboard,
  countLinksByStatus,
  filterLinksByBoardFilters,
  formatLinksAsMarkdown,
  formatLinksAsPlainUrls,
  getVisibleLinkTags,
  matchesBoardFilters,
  normalizeTagFilterList,
  pickNextTabGroupColor,
  removeTagFromFilterList,
  scrollContainerBy,
  scrollToBoardColumn,
  toggleTagInFilterList,
} from '@/lib/tab-ui-helpers';
import { isLinkBroken } from '@/lib/workspace-hygiene';
import { IconSwap } from '@/components/IconSwap';
import {
  formatShortcutCopy,
  useIsMacPlatform,
} from '@/lib/platform';
import { useAnimatedPresence } from '@/lib/usePresence';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import {
  LaneClusterEntry,
  LaneColumn,
} from '@/components/kanban/LaneColumn';
import {
  BoardFacetFilter,
  BoardFilterBar,
} from '@/components/kanban/BoardFilterBar';
import { TagExplorerBar } from '@/components/kanban/TagExplorerBar';
import { BoardListView } from '@/components/kanban/BoardListView';
import { MobileLinkSheet } from '@/components/kanban/MobileLinkSheet';
import { BoardBottomNav } from '@/components/kanban/BoardBottomNav';
import { BulkActionBar } from '@/components/kanban/BulkActionBar';
import {
  OpenAllConfirmModal,
  PendingOpenAllState,
} from '@/components/kanban/OpenAllConfirmModal';
import { snapshotDataTransfer } from '@/components/kanban/board-drop-utils';
import type { ImportModalPrefill } from '@/components/ChromeTabGroupModal';
import type { HygieneStudioTab } from '@/components/HygieneStudioModal';

export interface KanbanBoardProps {
  onOpenAddModal: (defaultStatus?: LinkStatus, defaultFolderId?: string) => void;
  onEditLink?: (link: LinkItem) => void;
  onOpenImportModal?: (prefill?: ImportModalPrefill) => void;
  onOpenHygieneStudio?: (tab?: HygieneStudioTab) => void;
  isMobileDrawerOpen?: boolean;
  onOpenMobileDrawer?: () => void;
  mobileDrawerTriggerRef?: React.RefObject<HTMLButtonElement | null>;
  activeTags?: readonly string[];
  onActiveTagsChange?: (tags: string[]) => void;
  tagFilterMode?: BoardTagFilterMode;
  onTagFilterModeChange?: (mode: BoardTagFilterMode) => void;
  statusFilter?: BoardStatusFilter;
  onStatusFilterChange?: (status: BoardStatusFilter) => void;
  activeFacets?: ReadonlySet<BoardFacetFilter>;
  onActiveFacetsChange?: (facets: Set<BoardFacetFilter>) => void;
}

type BoardActionNotice =
  | {
      id: string;
      kind: 'bulk-copied';
      count: number;
    }
  | {
      id: string;
      kind: 'bulk-copy-failed';
    }
  | {
      id: string;
      kind: 'bulk-tagged';
      count: number;
      tag: string;
    }
  | {
      id: string;
      kind: 'bulk-tag-removed';
      count: number;
      tag: string;
    }
  | {
      id: string;
      kind: 'url-copied';
    }
  | {
      id: string;
      kind: 'share-copied';
      groupName: string;
    }
  | {
      id: string;
      kind: 'share-too-large';
    };

const EMPTY_LINKS: LinkItem[] = [];
const EMPTY_IDS: string[] = [];
const EMPTY_CLUSTER_ITEMS: LaneClusterEntry['items'] = [];
const EMPTY_SELECTED_IDS: ReadonlySet<string> = new Set();
const EMPTY_DUPLICATE_MAP: ReadonlyMap<string, DuplicateLinkInfo> = new Map();
const BOARD_NEW_GROUP_DROP_DATA = { type: 'new-group' } as const;
const OPEN_ALL_CONFIRM_THRESHOLD = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const COLLAPSE_WAVE_STEP_MS = 30;
const COLLAPSE_WAVE_MAX_SPREAD_MS = 210;

function isLinkOlderThanDays(link: LinkItem, days: number, nowMs: number): boolean {
  if (link.status !== LinkStatus.UNREAD) return false;
  const parsed = Date.parse(link.created_at || '');
  if (!Number.isFinite(parsed)) return false;
  return nowMs - parsed >= days * DAY_MS;
}

function resolveEventTargetElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

function createLaneClusterMemoizer() {
  let prevCache = new Map<
    string,
    { rawLinks: LinkItem[]; entry: LaneClusterEntry }
  >();

  return (
    visibleGroups: Folder[],
    links: LinkItem[],
    folderIdSet: Set<string>
  ): Map<string, LaneClusterEntry> => {
    const byGroup = new Map<string, LinkItem[]>();
    for (const group of visibleGroups) {
      byGroup.set(group.id, []);
    }
    for (const link of links) {
      const gid =
        !link.folder_id || !folderIdSet.has(link.folder_id)
          ? '__ungrouped__'
          : link.folder_id;
      const bucket = byGroup.get(gid);
      if (bucket) {
        bucket.push(link);
      }
    }

    const nextCache = new Map<
      string,
      { rawLinks: LinkItem[]; entry: LaneClusterEntry }
    >();
    const result = new Map<string, LaneClusterEntry>();

    for (const [gid, rawLinks] of byGroup.entries()) {
      const cached = prevCache.get(gid);
      if (
        cached &&
        cached.rawLinks.length === rawLinks.length &&
        cached.rawLinks.every((item, idx) => item === rawLinks[idx])
      ) {
        nextCache.set(gid, cached);
        result.set(gid, cached.entry);
        continue;
      }

      const sorted = sortGroupLinks(rawLinks).sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        return pinDiff;
      });
      const { items } = clusterGroupLinksBySource(sorted, {
        preserveOrder: true,
      });
      const itemIds = sorted.map((l) => l.id);
      const entry: LaneClusterEntry = {
        groupLinks: sorted,
        itemIds,
        itemIdSet: new Set(itemIds),
        items,
      };
      nextCache.set(gid, { rawLinks, entry });
      result.set(gid, entry);
    }

    prevCache = nextCache;
    return result;
  };
}

/** Preserves per-lane selected ID Set references for lanes whose selection did not change. */
function createLaneSelectedIdMemoizer() {
  let prevMap = new Map<string, ReadonlySet<string>>();

  return (
    selectedLinkIds: ReadonlySet<string>,
    groupedClusterMap: Map<string, LaneClusterEntry>
  ): Map<string, ReadonlySet<string>> => {
    if (selectedLinkIds.size === 0) {
      if (prevMap.size === 0) return prevMap;
      prevMap = new Map();
      return prevMap;
    }

    const nextMap = new Map<string, ReadonlySet<string>>();
    for (const [gid, entry] of groupedClusterMap.entries()) {
      let laneSet: Set<string> | null = null;
      for (const id of entry.itemIds) {
        if (selectedLinkIds.has(id)) {
          if (!laneSet) laneSet = new Set<string>();
          laneSet.add(id);
        }
      }
      if (!laneSet) continue;
      const prevSet = prevMap.get(gid);
      if (
        prevSet &&
        prevSet.size === laneSet.size &&
        Array.from(laneSet).every((id) => prevSet.has(id))
      ) {
        nextMap.set(gid, prevSet);
      } else {
        nextMap.set(gid, laneSet);
      }
    }

    prevMap = nextMap;
    return nextMap;
  };
}

function areDuplicateInfosEqual(
  a: DuplicateLinkInfo,
  b: DuplicateLinkInfo
): boolean {
  if (a === b) return true;
  if (
    a.urlKey !== b.urlKey ||
    a.colorIndex !== b.colorIndex ||
    a.totalCopies !== b.totalCopies ||
    a.peers.length !== b.peers.length
  ) {
    return false;
  }
  for (let i = 0; i < a.peers.length; i++) {
    const pa = a.peers[i];
    const pb = b.peers[i];
    if (
      pa.linkId !== pb.linkId ||
      pa.folderId !== pb.folderId ||
      pa.folderName !== pb.folderName
    ) {
      return false;
    }
  }
  return true;
}

/** Preserves per-lane duplicate sub-map and entry references so React.memo(LaneColumn) holds across unrelated edits. */
function createLaneDuplicateMapMemoizer() {
  let prevMap = new Map<string, ReadonlyMap<string, DuplicateLinkInfo>>();

  return (
    duplicateMap: ReadonlyMap<string, DuplicateLinkInfo>,
    groupedClusterMap: Map<string, LaneClusterEntry>
  ): Map<string, ReadonlyMap<string, DuplicateLinkInfo>> => {
    if (duplicateMap.size === 0) {
      if (prevMap.size === 0) return prevMap;
      prevMap = new Map();
      return prevMap;
    }

    const nextMap = new Map<string, ReadonlyMap<string, DuplicateLinkInfo>>();
    for (const [gid, entry] of groupedClusterMap.entries()) {
      const prevLaneMap = prevMap.get(gid);
      let nextLaneMap: Map<string, DuplicateLinkInfo> | null = null;
      let sameAsPrev = Boolean(prevLaneMap);
      let count = 0;

      for (const id of entry.itemIds) {
        const info = duplicateMap.get(id);
        if (!info) continue;
        count += 1;
        const prevInfo = prevLaneMap?.get(id);
        const stableInfo =
          prevInfo && areDuplicateInfosEqual(prevInfo, info) ? prevInfo : info;
        if (stableInfo !== prevInfo) {
          sameAsPrev = false;
        }
        if (!nextLaneMap) {
          nextLaneMap = new Map<string, DuplicateLinkInfo>();
        }
        nextLaneMap.set(id, stableInfo);
      }

      if (!nextLaneMap) continue;
      if (sameAsPrev && prevLaneMap && prevLaneMap.size === count) {
        nextMap.set(gid, prevLaneMap);
      } else {
        nextMap.set(gid, nextLaneMap);
      }
    }

    prevMap = nextMap;
    return nextMap;
  };
}

interface NewGroupDropZoneProps {
  isNativeDragOver: boolean;
  hasActiveWallpaper: boolean;
  isImportingGroup: boolean;
  onDragOver: (e: React.DragEvent<HTMLElement>) => void;
  onDragLeave: (e: React.DragEvent<HTMLElement>) => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
  onOpenImportModal?: (prefill?: ImportModalPrefill) => void;
}

/** Isolates `@dnd-kit` `useDroppable` hover updates to the drop card instead of re-rendering KanbanBoard. */
const NewGroupDropZone = React.memo(function NewGroupDropZone({
  isNativeDragOver,
  hasActiveWallpaper,
  isImportingGroup,
  onDragOver,
  onDragLeave,
  onDrop,
  onOpenImportModal,
}: NewGroupDropZoneProps) {
  const t = useLanguageStore((s) => s.t);
  const { activeLink } = useWorkspaceDndActive();
  const { setNodeRef, isOver } = useDroppable({
    id: 'new-group-drop-zone',
    data: BOARD_NEW_GROUP_DROP_DATA,
  });
  const isNewGroupDropActive =
    isNativeDragOver || (Boolean(activeLink) && isOver);

  return (
    <section
      ref={setNodeRef}
      id="tab-group-drop-new"
      data-testid="drop-new-tab-group-zone"
      aria-label={t.board.dropNewGroupTitle}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`w-[min(calc(100vw-3.5rem),264px)] sm:w-[256px] md:w-[272px] shrink-0 rounded-[var(--tf-radius-lg)] border border-dashed p-4 min-h-[188px] flex flex-col items-center justify-center text-center gap-2.5 transition-[color,background-color,border-color,scale] duration-[180ms] ease-out select-none ${
        isNewGroupDropActive
          ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] ring-1 ring-[var(--tf-accent)] scale-[1.01]'
          : hasActiveWallpaper
          ? 'border-[var(--tf-border-strong)] bg-[var(--tf-surface)] tf-popover hover:border-[var(--tf-accent)]'
          : 'border-[var(--tf-border-control)] bg-[var(--tf-surface)]/55 hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-surface)]'
      }`}
    >
      <IconSwap
        active={isImportingGroup}
        className="w-5 h-5 shrink-0"
        idle={
          <FolderPlus
            className={`w-5 h-5 transition-colors duration-150 ease-out ${
              isNewGroupDropActive
                ? 'text-[var(--tf-accent)]'
                : 'text-[var(--tf-text-secondary)]'
            }`}
          />
        }
        busy={
          <Loader2
            className={`w-5 h-5 text-[var(--tf-accent)] ${
              isImportingGroup ? 'animate-spin' : ''
            }`}
          />
        }
      />

      <div className="space-y-1">
        <h2 className="tf-text-body font-semibold text-[var(--tf-text)]">
          {isImportingGroup
            ? t.board.creatingGroupStatus
            : isNewGroupDropActive
            ? t.board.dropNewGroupActive
            : t.board.dropNewGroupTitle}
        </h2>
        <p className="tf-text-sm text-[var(--tf-text-muted)] leading-relaxed">
          {t.board.dropNewGroupSubtext}
        </p>
      </div>

      {onOpenImportModal && (
        <button
          type="button"
          onClick={() => onOpenImportModal()}
          className="mt-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3.5 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
        >
          <FolderPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.board.emptyBoardImportBtn}</span>
        </button>
      )}
    </section>
  );
});

export function KanbanBoard({
  onOpenAddModal,
  onEditLink,
  onOpenImportModal,
  onOpenHygieneStudio,
  isMobileDrawerOpen = false,
  onOpenMobileDrawer,
  mobileDrawerTriggerRef,
  activeTags: activeTagsProp,
  onActiveTagsChange,
  tagFilterMode: tagFilterModeProp,
  onTagFilterModeChange,
  statusFilter: statusFilterProp,
  onStatusFilterChange,
  activeFacets: activeFacetsProp,
  onActiveFacetsChange,
}: KanbanBoardProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const cardDensity = useLinkStore((s) => s.cardDensity);
  const newlyCreatedGroupId = useLinkStore((s) => s.newlyCreatedGroupId);
  const isImportingGroup = useLinkStore((s) => s.isImportingGroup);
  const isLoading = useLinkStore((s) => s.isLoading);
  const cloudSyncStatus = useLinkStore((s) => s.cloudSyncStatus);
  const cloudLoadFailed = useLinkStore((s) => s.cloudLoadFailed);
  const archivedLoaded = useLinkStore((s) => s.archivedLoaded);
  const archivedCloudCount = useLinkStore((s) => s.archivedCloudCount);
  const errorMessage = useLinkStore((s) => s.errorMessage);
  const workspaceNotice = useLinkStore((s) => s.workspaceNotice);
  const highlightedLinkId = useLinkStore((s) => s.highlightedLinkId);
  const highlightNonce = useLinkStore((s) => s.highlightNonce);
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const clearNewlyCreatedGroupId = useLinkStore(
    (s) => s.clearNewlyCreatedGroupId
  );
  const setErrorMessage = useLinkStore((s) => s.setErrorMessage);
  const clearError = useLinkStore((s) => s.clearError);
  const reconnectCloudSync = useLinkStore((s) => s.reconnectCloudSync);
  const ensureArchivedLinksLoaded = useLinkStore(
    (s) => s.ensureArchivedLinksLoaded
  );
  const clearNotice = useLinkStore((s) => s.clearNotice);
  const notifyPopupsBlocked = useLinkStore((s) => s.notifyPopupsBlocked);
  const clearHighlightedLinkId = useLinkStore((s) => s.clearHighlightedLinkId);
  const highlightLink = useLinkStore((s) => s.highlightLink);
  const addLink = useLinkStore((s) => s.addLink);
  const addLinksBatchToFolder = useLinkStore((s) => s.addLinksBatchToFolder);
  const updateLink = useLinkStore((s) => s.updateLink);
  const deleteLink = useLinkStore((s) => s.deleteLink);
  const bulkMoveLinks = useLinkStore((s) => s.bulkMoveLinks);
  const bulkDeleteLinks = useLinkStore((s) => s.bulkDeleteLinks);
  const bulkUpdateLinksStatus = useLinkStore((s) => s.bulkUpdateLinksStatus);
  const bulkAddTagToLinks = useLinkStore((s) => s.bulkAddTagToLinks);
  const bulkRemoveTagFromLinks = useLinkStore((s) => s.bulkRemoveTagFromLinks);
  const createFolder = useLinkStore((s) => s.createFolder);
  const createFolderWithLinks = useLinkStore((s) => s.createFolderWithLinks);
  const importWorkspaceBackup = useLinkStore((s) => s.importWorkspaceBackup);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const toggleFolderCollapsed = useLinkStore((s) => s.toggleFolderCollapsed);
  const toggleFolderPinned = useLinkStore((s) => s.toggleFolderPinned);
  const setAllFoldersCollapsed = useLinkStore((s) => s.setAllFoldersCollapsed);
  const moveFolderStep = useLinkStore((s) => s.moveFolderStep);
  const reparentFolder = useLinkStore((s) => s.reparentFolder);
  const sortFolderLinks = useLinkStore((s) => s.sortFolderLinks);
  const reorderFolders = useLinkStore((s) => s.reorderFolders);
  const enrichmentProgress = useEnrichmentStore((s) => s.progress);
  const cancelEnrichment = useEnrichmentStore((s) => s.cancelEnrichment);
  const viewMode = usePreferencesStore((s) => s.viewMode);
  const setViewMode = usePreferencesStore((s) => s.setViewMode);
  const undoToast = useUndoStore((s) => s.activeToast);
  const undoCommand = useUndoStore((s) => s.undo);
  const redoCommand = useUndoStore((s) => s.redo);
  const dismissUndoToast = useUndoStore((s) => s.dismissToast);

  const mode = useThemeStore((s) => s.mode);
  const t = useLanguageStore((s) => s.t);
  const isMac = useIsMacPlatform();
  const bgKind = useBackgroundStore((s) => s.config.kind);
  const bgCustomUrl = useBackgroundStore((s) => s.config.customUrl);
  const bgGroupTransparency = useBackgroundStore(
    (s) => s.config.groupTransparency
  );
  const bgUploadedObjectUrl = useBackgroundStore((s) => s.uploadedObjectUrl);
  const bgImageLoadError = useBackgroundStore((s) => s.imageLoadError);
  const hasActiveWallpaper =
    !bgImageLoadError &&
    Boolean(
      resolveActiveBackgroundSrc(
        { kind: bgKind, customUrl: bgCustomUrl },
        bgUploadedObjectUrl
      )
    );
  const laneTransparencyVars = useMemo(
    () =>
      getLaneTransparencyCssVars(
        bgGroupTransparency,
        hasActiveWallpaper
      ),
    [bgGroupTransparency, hasActiveWallpaper]
  );
  const isLaneTranslucent = Boolean(laneTransparencyVars);
  const getDndActiveLinkId = useWorkspaceDndGetActiveLinkId();
  const groupStyles = getTabGroupStyles(mode);

  const [uncontrolledStatusFilter, setUncontrolledStatusFilter] =
    useState<BoardStatusFilter>('active');
  const isStatusFilterControlled = statusFilterProp !== undefined;
  const statusFilter = isStatusFilterControlled
    ? statusFilterProp
    : uncontrolledStatusFilter;

  const setStatusFilter = useCallback(
    (nextStatus: BoardStatusFilter) => {
      if (nextStatus === 'archived') {
        void ensureArchivedLinksLoaded();
      }
      if (!isStatusFilterControlled) {
        setUncontrolledStatusFilter(nextStatus);
      }
      onStatusFilterChange?.(nextStatus);
    },
    [ensureArchivedLinksLoaded, isStatusFilterControlled, onStatusFilterChange]
  );

  useEffect(() => {
    if (statusFilter === 'archived' && !archivedLoaded) {
      void ensureArchivedLinksLoaded();
    }
  }, [statusFilter, archivedLoaded, ensureArchivedLinksLoaded]);

  const [uncontrolledTags, setUncontrolledTags] = useState<string[]>([]);
  const isTagsControlled = activeTagsProp !== undefined;
  const activeTags = useMemo(
    () =>
      normalizeTagFilterList(
        isTagsControlled ? activeTagsProp : uncontrolledTags
      ),
    [isTagsControlled, activeTagsProp, uncontrolledTags]
  );
  const activeTagKeys = useMemo(
    () => new Set(activeTags.map((tag) => tag.toLowerCase())),
    [activeTags]
  );

  const setActiveTags = useCallback(
    (nextTags: string[]) => {
      const normalized = normalizeTagFilterList(nextTags);
      if (!isTagsControlled) {
        setUncontrolledTags(normalized);
      }
      onActiveTagsChange?.(normalized);
    },
    [isTagsControlled, onActiveTagsChange]
  );

  const [uncontrolledTagMode, setUncontrolledTagMode] =
    useState<BoardTagFilterMode>('all');
  const isTagModeControlled = tagFilterModeProp !== undefined;
  const tagFilterMode: BoardTagFilterMode = isTagModeControlled
    ? tagFilterModeProp
    : uncontrolledTagMode;

  const setTagFilterMode = useCallback(
    (nextMode: BoardTagFilterMode) => {
      if (!isTagModeControlled) {
        setUncontrolledTagMode(nextMode);
      }
      onTagFilterModeChange?.(nextMode);
    },
    [isTagModeControlled, onTagFilterModeChange]
  );

  const [uncontrolledFacets, setUncontrolledFacets] = useState<
    Set<BoardFacetFilter>
  >(() => new Set());
  const isFacetsControlled = activeFacetsProp !== undefined;
  const activeFacets = isFacetsControlled
    ? activeFacetsProp
    : uncontrolledFacets;
  const activeFacetsRef = useRef<ReadonlySet<BoardFacetFilter>>(activeFacets);

  useEffect(() => {
    activeFacetsRef.current = activeFacets;
  }, [activeFacets]);

  const updateFacets = useCallback(
    (updater: (prev: ReadonlySet<BoardFacetFilter>) => Set<BoardFacetFilter>) => {
      const next = updater(activeFacetsRef.current);
      activeFacetsRef.current = next;
      if (!isFacetsControlled) {
        setUncontrolledFacets(next);
      }
      onActiveFacetsChange?.(next);
    },
    [isFacetsControlled, onActiveFacetsChange]
  );

  const handleToggleFacet = useCallback(
    (facet: BoardFacetFilter) => {
      updateFacets((prev) => {
        const next = new Set(prev);
        if (facet === 'stale30') {
          if (next.has('stale30')) {
            next.delete('stale30');
          } else {
            next.delete('stale90');
            next.add('stale30');
          }
        } else if (facet === 'stale90') {
          if (next.has('stale90')) {
            next.delete('stale90');
          } else {
            next.delete('stale30');
            next.add('stale90');
          }
        } else if (next.has(facet)) {
          next.delete(facet);
        } else {
          next.add(facet);
        }
        return next;
      });
    },
    [updateFacets]
  );

  const [isTagExplorerOpen, setIsTagExplorerOpen] = useState(false);
  const [showEmptyLanesOverride, setShowEmptyLanesOverride] = useState(false);
  const [mobileSheetLinkId, setMobileSheetLinkId] = useState<string | null>(
    null
  );

  const handleToggleTagExplorer = useCallback(() => {
    setIsTagExplorerOpen((prev) => !prev);
  }, []);

  const handleCloseTagExplorer = useCallback(() => {
    setIsTagExplorerOpen(false);
  }, []);

  const handleToggleShowEmptyLanes = useCallback(() => {
    setShowEmptyLanesOverride((prev) => !prev);
  }, []);

  const handleCloseMobileSheet = useCallback(() => {
    setMobileSheetLinkId(null);
  }, []);

  const [linkDropTarget, setLinkDropTarget] = useState<{
    linkId: string;
    groupId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const [folderDropTarget, setFolderDropTarget] = useState<{
    groupId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [openActionsMenuId, setOpenActionsMenuId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [bookmarkDropAssist, setBookmarkDropAssist] = useState<{
    folderId: string;
    folderName: string;
  } | null>(null);
  const [isExternalBoardDragOver, setIsExternalBoardDragOver] = useState(false);
  const [pendingOpenAll, setPendingOpenAll] =
    useState<PendingOpenAllState | null>(null);
  const [selectedLinkIds, setSelectedLinkIds] = useState<Set<string>>(
    () => new Set()
  );
  const [isBulkMutating, setIsBulkMutating] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<BoardActionNotice | null>(null);
  const [collapseWaveByFolderId, setCollapseWaveByFolderId] = useState<
    ReadonlyMap<string, { delayMs: number; nonce: number }>
  >(() => new Map());

  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const bottomNavListRef = useRef<HTMLDivElement | null>(null);
  const boardBookmarkFileInputRef = useRef<HTMLInputElement | null>(null);
  const collapseWaveNonceRef = useRef(0);
  const visibleGroupsRef = useRef<Folder[]>([]);
  const lastSelectedAnchorRef = useRef<{
    linkId: string;
    groupId: string;
  } | null>(null);
  const groupedClusterMapRef = useRef<Map<string, LaneClusterEntry>>(new Map());
  const statusFilterRef = useRef<BoardStatusFilter>(statusFilter);
  const activeTagsRef = useRef<readonly string[]>(activeTags);
  const tagFilterModeRef = useRef<BoardTagFilterMode>(tagFilterMode);
  const bookmarkDropAssistRef = useRef(bookmarkDropAssist);

  useEffect(() => {
    statusFilterRef.current = statusFilter;
  }, [statusFilter]);

  useEffect(() => {
    activeTagsRef.current = activeTags;
  }, [activeTags]);

  useEffect(() => {
    tagFilterModeRef.current = tagFilterMode;
  }, [tagFilterMode]);

  useEffect(() => {
    bookmarkDropAssistRef.current = bookmarkDropAssist;
  }, [bookmarkDropAssist]);

  const handleRemoveTagFilter = useCallback(
    (tag: string) => {
      setActiveTags(removeTagFromFilterList(activeTagsRef.current, tag));
    },
    [setActiveTags]
  );

  const handleToggleTagFilterMode = useCallback(() => {
    setTagFilterMode(tagFilterModeRef.current === 'any' ? 'all' : 'any');
  }, [setTagFilterMode]);

  // Refs keep drag/edit callbacks referentially stable so React.memo on LaneColumn,
  // TabSubGroup, TabCard, and BottomNavFolderButton holds across drag/hover/edit updates.
  const draggedFolderIdRef = useRef<string | null>(null);
  const linkDropTargetRef = useRef<{
    linkId: string;
    groupId: string;
    position: 'before' | 'after';
  } | null>(null);
  const folderDropTargetRef = useRef<{
    groupId: string;
    position: 'before' | 'after';
  } | null>(null);
  const dragOverGroupIdRef = useRef<string | null>(null);
  const editingGroupIdRef = useRef<string | null>(null);

  useEffect(() => {
    draggedFolderIdRef.current = draggedFolderId;
  }, [draggedFolderId]);

  useEffect(() => {
    linkDropTargetRef.current = linkDropTarget;
  }, [linkDropTarget]);

  useEffect(() => {
    folderDropTargetRef.current = folderDropTarget;
  }, [folderDropTarget]);

  useEffect(() => {
    dragOverGroupIdRef.current = dragOverGroupId;
  }, [dragOverGroupId]);

  useEffect(() => {
    editingGroupIdRef.current = editingGroupId;
  }, [editingGroupId]);

  const duplicateMap = useMemo(
    () =>
      computeDuplicateHighlightMap(links, folders, t.board.ungroupedGroupTitle),
    [links, folders, t.board.ungroupedGroupTitle]
  );
  const duplicateMapRef = useRef(duplicateMap);
  useEffect(() => {
    duplicateMapRef.current = duplicateMap;
  }, [duplicateMap]);

  const availableWorkspaceTags = useMemo(
    () => collectAvailableTags(links),
    [links]
  );

  const statusCounts = useMemo(() => countLinksByStatus(links), [links]);
  const archivedBadgeCount =
    !archivedLoaded && archivedCloudCount !== null
      ? archivedCloudCount
      : statusCounts.archived;

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const nowMsRef = useRef(nowMs);
  useEffect(() => {
    nowMsRef.current = nowMs;
  }, [nowMs]);
  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 10 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, []);

  const facetCounts = useMemo(() => {
    let pinned = 0;
    let stale30 = 0;
    let stale90 = 0;
    let broken = 0;
    let duplicates = 0;
    for (const item of links) {
      if (item.status === LinkStatus.ARCHIVED && statusFilter !== 'archived') {
        continue;
      }
      if (item.pinned) pinned += 1;
      if (isLinkOlderThanDays(item, 30, nowMs)) stale30 += 1;
      if (isLinkOlderThanDays(item, 90, nowMs)) stale90 += 1;
      if (isLinkBroken(item)) broken += 1;
      if (duplicateMap.has(item.id)) duplicates += 1;
    }
    return { pinned, stale30, stale90, broken, duplicates };
  }, [links, statusFilter, duplicateMap, nowMs]);

  const isBoardFiltered =
    statusFilter !== 'active' ||
    activeTags.length > 0 ||
    activeFacets.size > 0;

  const filteredLinks = useMemo(() => {
    const base = filterLinksByBoardFilters(
      links,
      statusFilter,
      activeTags,
      tagFilterMode
    );
    if (activeFacets.size === 0) return base;
    return base.filter((item) => {
      if (activeFacets.has('pinned') && !item.pinned) return false;
      if (activeFacets.has('stale30') && !isLinkOlderThanDays(item, 30, nowMs))
        return false;
      if (activeFacets.has('stale90') && !isLinkOlderThanDays(item, 90, nowMs))
        return false;
      if (activeFacets.has('broken') && !isLinkBroken(item)) return false;
      if (activeFacets.has('duplicates') && !duplicateMap.has(item.id))
        return false;
      return true;
    });
  }, [
    links,
    statusFilter,
    activeTags,
    tagFilterMode,
    activeFacets,
    duplicateMap,
    nowMs,
  ]);

  const bottomNavFolderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of filteredLinks) {
      if (!item.folder_id) continue;
      map.set(item.folder_id, (map.get(item.folder_id) ?? 0) + 1);
    }
    return map;
  }, [filteredLinks]);

  const setDraggedFolderIdSync = useCallback((next: string | null) => {
    draggedFolderIdRef.current = next;
    setDraggedFolderId(next);
  }, []);

  const setDragOverGroupIdSync = useCallback((next: string | null) => {
    dragOverGroupIdRef.current = next;
    setDragOverGroupId((prev) => (prev === next ? prev : next));
  }, []);

  const setLinkDropTargetSync = useCallback(
    (
      next: {
        linkId: string;
        groupId: string;
        position: 'before' | 'after';
      } | null
    ) => {
      const prev = linkDropTargetRef.current;
      if (
        prev === next ||
        (prev &&
          next &&
          prev.linkId === next.linkId &&
          prev.groupId === next.groupId &&
          prev.position === next.position)
      ) {
        return;
      }
      linkDropTargetRef.current = next;
      setLinkDropTarget(next);
    },
    []
  );

  const setFolderDropTargetSync = useCallback(
    (
      next: {
        groupId: string;
        position: 'before' | 'after';
      } | null
    ) => {
      const prev = folderDropTargetRef.current;
      if (
        prev === next ||
        (prev &&
          next &&
          prev.groupId === next.groupId &&
          prev.position === next.position)
      ) {
        return;
      }
      folderDropTargetRef.current = next;
      setFolderDropTarget(next);
    },
    []
  );

  const handleCloseOpenAllModal = useCallback(() => {
    setPendingOpenAll(null);
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedLinkIds((prev) => (prev.size === 0 ? prev : new Set()));
    lastSelectedAnchorRef.current = null;
  }, []);

  useEffect(() => {
    if (selectedLinkIds.size === 0) return;
    const handleEscapeClear = (e: KeyboardEvent) => {
      if (e.isComposing || e.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"]')) return;
      const targetEl = resolveEventTargetElement(e.target);
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          (targetEl as HTMLElement).isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      handleClearSelection();
    };
    window.addEventListener('keydown', handleEscapeClear);
    return () => window.removeEventListener('keydown', handleEscapeClear);
  }, [selectedLinkIds.size, handleClearSelection]);

  useEffect(() => {
    const clearNativeDragState = () => {
      setIsExternalBoardDragOver(false);
      setDraggedFolderIdSync(null);
      setDragOverGroupIdSync(null);
      setLinkDropTargetSync(null);
      setFolderDropTargetSync(null);
    };
    window.addEventListener('dragend', clearNativeDragState);
    window.addEventListener('drop', clearNativeDragState);
    return () => {
      window.removeEventListener('dragend', clearNativeDragState);
      window.removeEventListener('drop', clearNativeDragState);
    };
  }, [
    setDraggedFolderIdSync,
    setDragOverGroupIdSync,
    setLinkDropTargetSync,
    setFolderDropTargetSync,
  ]);

  useEffect(() => {
    if (!activeFolderId) return;
    const rafId = requestAnimationFrame(() =>
      scrollToBoardColumn(activeFolderId)
    );
    return () => cancelAnimationFrame(rafId);
  }, [activeFolderId]);

  useEffect(() => {
    setBookmarkDropAssist((prev) => {
      if (!prev) return prev;
      if (activeFolderId && activeFolderId !== prev.folderId) {
        return null;
      }
      const folderStillExists = folders.some((f) => f.id === prev.folderId);
      const hasLinks = links.some((l) => l.folder_id === prev.folderId);
      if (!folderStillExists || hasLinks) {
        return null;
      }
      return prev;
    });
  }, [activeFolderId, folders, links]);

  useEffect(() => {
    if (!workspaceNotice?.id) return;
    setBulkNotice(null);
    const timer = window.setTimeout(() => {
      clearNotice();
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [workspaceNotice, clearNotice]);

  useEffect(() => {
    if (!bulkNotice?.id) return;
    const timer = window.setTimeout(() => {
      setBulkNotice((prev) => (prev?.id === bulkNotice.id ? null : prev));
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [bulkNotice]);

  useEffect(() => {
    if (!undoToast?.id) return;
    const timer = window.setTimeout(() => {
      dismissUndoToast();
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [undoToast, dismissUndoToast]);

  const executeUnifiedUndo = useCallback(async () => {
    if (useUndoStore.getState().canUndo) {
      await undoCommand();
    }
  }, [undoCommand]);

  const executeUnifiedRedo = useCallback(async () => {
    if (useUndoStore.getState().canRedo) {
      await redoCommand();
    }
  }, [redoCommand]);

  useEffect(() => {
    const handleUndoRedoKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const lowerKey = e.key.toLowerCase();
      const isUndoKey = lowerKey === 'z' && !e.shiftKey;
      const isRedoKey =
        (lowerKey === 'z' && e.shiftKey) || (lowerKey === 'y' && !e.shiftKey);
      if (!isUndoKey && !isRedoKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const targetEl = resolveEventTargetElement(e.target);
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          (targetEl as HTMLElement).isContentEditable ||
          Boolean(targetEl.closest('[contenteditable="true"]')))
      ) {
        return;
      }

      if (isRedoKey) {
        if (!useUndoStore.getState().canRedo) return;
        e.preventDefault();
        void executeUnifiedRedo();
        return;
      }

      if (!useUndoStore.getState().canUndo) return;
      e.preventDefault();
      void executeUnifiedUndo();
    };
    window.addEventListener('keydown', handleUndoRedoKeyDown);
    return () => window.removeEventListener('keydown', handleUndoRedoKeyDown);
  }, [executeUnifiedUndo, executeUnifiedRedo]);

  useEffect(() => {
    if (!highlightedLinkId) return;
    const state = useLinkStore.getState();
    const targetLink = state.links.find((l) => l.id === highlightedLinkId);
    const targetFolder = targetLink?.folder_id
      ? state.folders.find((f) => f.id === targetLink.folder_id) ?? null
      : null;
    const hasFolder = Boolean(targetFolder);
    const targetFolderId = hasFolder ? targetFolder!.id : '__ungrouped__';

    if (targetLink) {
      const currentStatusFilter = statusFilterRef.current;
      const currentTags = activeTagsRef.current;
      const currentTagMode = tagFilterModeRef.current;
      if (
        !matchesBoardFilters(
          targetLink,
          currentStatusFilter,
          currentTags,
          currentTagMode
        )
      ) {
        if (targetLink.status === LinkStatus.ARCHIVED) {
          setStatusFilter('archived');
        } else if (currentStatusFilter !== 'active') {
          setStatusFilter('active');
        }
        if (
          currentTags.length > 0 &&
          !matchesBoardFilters(
            targetLink,
            targetLink.status === LinkStatus.ARCHIVED ? 'archived' : 'active',
            currentTags,
            currentTagMode
          )
        ) {
          setActiveTags([]);
        }
      }
      const currentFacets = activeFacetsRef.current;
      if (currentFacets.size > 0) {
        const currentNow = nowMsRef.current;
        const currentDupMap = duplicateMapRef.current;
        let hasBlockingFacet = false;
        const remaining = new Set<BoardFacetFilter>();
        for (const facet of currentFacets) {
          const matchesFacet =
            facet === 'pinned'
              ? Boolean(targetLink.pinned)
              : facet === 'stale30'
              ? isLinkOlderThanDays(targetLink, 30, currentNow)
              : facet === 'stale90'
              ? isLinkOlderThanDays(targetLink, 90, currentNow)
              : facet === 'broken'
              ? isLinkBroken(targetLink)
              : facet === 'duplicates'
              ? currentDupMap.has(targetLink.id)
              : true;
          if (matchesFacet) {
            remaining.add(facet);
          } else {
            hasBlockingFacet = true;
          }
        }
        if (hasBlockingFacet) {
          updateFacets(() => remaining);
        }
      }
    }

    if (targetFolder?.collapsed) {
      void updateFolder(targetFolder.id, { collapsed: false });
    }

    // If currently focused on a subtree that excludes the target link, exit focus so it becomes visible.
    if (state.activeFolderId) {
      const focusedIds = getDescendantFolderIds(
        state.folders,
        state.activeFolderId
      );
      if (!hasFolder || !focusedIds.has(targetFolderId)) {
        setActiveFolderId(null);
      }
    }

    const focusAndScrollTimer = window.setTimeout(() => {
      scrollToBoardColumn(targetFolderId, highlightedLinkId);
    }, 60);

    const clearTimer = window.setTimeout(() => {
      clearHighlightedLinkId();
    }, 4500);

    return () => {
      window.clearTimeout(focusAndScrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [
    highlightedLinkId,
    highlightNonce,
    clearHighlightedLinkId,
    setActiveFolderId,
    setActiveTags,
    setStatusFilter,
    updateFolder,
    updateFacets,
  ]);

  useEffect(() => {
    if (!newlyCreatedGroupId) return;
    const targetFolder = folders.find((f) => f.id === newlyCreatedGroupId);
    if (!targetFolder) return;

    const currentActive = useLinkStore.getState().activeFolderId;
    if (currentActive) {
      const focusedIds = getDescendantFolderIds(folders, currentActive);
      if (!focusedIds.has(newlyCreatedGroupId)) {
        setActiveFolderId(null);
      }
    }
    editingGroupIdRef.current = newlyCreatedGroupId;
    setEditingGroupId(newlyCreatedGroupId);

    const timerId = window.setTimeout(() => {
      scrollToBoardColumn(newlyCreatedGroupId);

      const inputEl = document.getElementById(
        `tab-group-title-input-${newlyCreatedGroupId}`
      ) as HTMLInputElement | null;
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
      clearNewlyCreatedGroupId();
    }, 60);

    return () => window.clearTimeout(timerId);
  }, [newlyCreatedGroupId, folders, clearNewlyCreatedGroupId, setActiveFolderId]);

  const handleCreateGroupFromParsedPayload = useCallback(
    async (parsed: ParsedTabGroupDrop) => {
      setBookmarkDropAssist(null);
      const { createFoldersFromParsedDrop } = await import(
        '@/lib/tab-group-drop'
      );
      await createFoldersFromParsedDrop({
        parsed,
        defaultGroupName: t.board.defaultNewGroupName,
        getFolderCount: () => useLinkStore.getState().folders.length,
        createFolderWithLinks,
        importWorkspaceBackup,
      });
    },
    [createFolderWithLinks, importWorkspaceBackup, t.board.defaultNewGroupName]
  );

  const handleEmptyBookmarkFolderDrop = useCallback(
    async (
      suggestedName?: string,
      targetExistingFolderId?: string | null
    ) => {
      const state = useLinkStore.getState();
      const desiredName =
        (suggestedName && suggestedName.trim()) || t.board.defaultNewGroupName;

      // Reuse an existing empty folder if dropped directly on an empty column or if the previous assist folder is still empty
      const candidateEmptyFolderId =
        targetExistingFolderId && targetExistingFolderId !== '__ungrouped__'
          ? targetExistingFolderId
          : bookmarkDropAssistRef.current?.folderId ?? null;

      if (candidateEmptyFolderId) {
        const existingFolder = state.folders.find(
          (f) => f.id === candidateEmptyFolderId
        );
        const hasLinksInCandidate = state.links.some(
          (l) => l.folder_id === candidateEmptyFolderId
        );
        if (existingFolder && !hasLinksInCandidate) {
          useLinkStore.setState({
            activeFolderId: null,
            newlyCreatedGroupId: existingFolder.id,
          });
          setBookmarkDropAssist({
            folderId: existingFolder.id,
            folderName: existingFolder.name,
          });
          return;
        }
      }

      const nextColor = pickNextTabGroupColor(state.folders.length);
      const created = await createFolder(desiredName, null, nextColor);
      if (created) {
        useLinkStore.setState({
          activeFolderId: null,
          newlyCreatedGroupId: created.id,
        });
        setBookmarkDropAssist({
          folderId: created.id,
          folderName: created.name,
        });
      }
    },
    [createFolder, t.board.defaultNewGroupName]
  );

  useEffect(() => {
    const handleSidebarEmptyBookmarkDrop = (e: Event) => {
      const detail = (
        e as CustomEvent<{ folderId: string; folderName: string }>
      ).detail;
      if (detail?.folderId) {
        setBookmarkDropAssist({
          folderId: detail.folderId,
          folderName: detail.folderName,
        });
      }
    };
    window.addEventListener(
      'tabflow:bookmark-folder-empty-drop',
      handleSidebarEmptyBookmarkDrop
    );
    return () =>
      window.removeEventListener(
        'tabflow:bookmark-folder-empty-drop',
        handleSidebarEmptyBookmarkDrop
      );
  }, []);

  const populateOrCreateFromParsedPayload = useCallback(
    async (parsed: ParsedTabGroupDrop) => {
      if (parsed.backup) {
        setBookmarkDropAssist(null);
        const { createFoldersFromParsedDrop } = await import(
          '@/lib/tab-group-drop'
        );
        return createFoldersFromParsedDrop({
          parsed,
          defaultGroupName: t.board.defaultNewGroupName,
          getFolderCount: () => useLinkStore.getState().folders.length,
          createFolderWithLinks,
          importWorkspaceBackup,
        });
      }
      if (parsed.tabs.length === 0) return false;
      const state = useLinkStore.getState();

      const candidateEmptyFolderId =
        bookmarkDropAssistRef.current?.folderId ?? state.activeFolderId ?? null;
      const candidateEmptyFolder =
        candidateEmptyFolderId && candidateEmptyFolderId !== '__ungrouped__'
          ? state.folders.find((f) => f.id === candidateEmptyFolderId) ?? null
          : null;
      const isCandidateEmpty =
        Boolean(candidateEmptyFolder) &&
        !state.links.some((l) => l.folder_id === candidateEmptyFolder?.id);

      const hasMultipleSections =
        Boolean(parsed.groups) &&
        (parsed.groups?.filter((g) => g.tabs.length > 0).length ?? 0) > 1;

      if (hasMultipleSections) {
        setBookmarkDropAssist(null);
        const { createFoldersFromParsedDrop } = await import(
          '@/lib/tab-group-drop'
        );
        return createFoldersFromParsedDrop({
          parsed,
          defaultGroupName: t.board.defaultNewGroupName,
          getFolderCount: () => useLinkStore.getState().folders.length,
          createFolderWithLinks,
          importWorkspaceBackup,
          onFirstEmptyCandidate:
            isCandidateEmpty && candidateEmptyFolder
              ? async (firstSec, resolvedName) => {
                  if (resolvedName !== candidateEmptyFolder.name) {
                    await updateFolder(candidateEmptyFolder.id, {
                      name: resolvedName,
                    });
                  }
                  await addLinksBatchToFolder(
                    candidateEmptyFolder.id,
                    firstSec.tabs.map((tab) => ({
                      url: tab.url,
                      title: tab.title,
                      tags: tab.tags ?? [],
                      status: LinkStatus.UNREAD,
                    }))
                  );
                }
              : undefined,
        });
      }

      if (isCandidateEmpty && candidateEmptyFolder) {
        setBookmarkDropAssist(null);
        if (
          parsed.groupName &&
          parsed.groupName.trim() &&
          candidateEmptyFolder.name === t.board.defaultNewGroupName
        ) {
          await updateFolder(candidateEmptyFolder.id, {
            name: sanitizeFolderNameInput(parsed.groupName),
          });
        }
        await addLinksBatchToFolder(
          candidateEmptyFolder.id,
          parsed.tabs.map((tab) => ({
            url: tab.url,
            title: tab.title,
            tags: tab.tags ?? [],
            status: LinkStatus.UNREAD,
          }))
        );
        return true;
      }

      if (
        parsed.isGroupPayload ||
        parsed.tabs.length > 1 ||
        state.folders.length === 0
      ) {
        await handleCreateGroupFromParsedPayload(parsed);
        return true;
      }

      const targetFolderId =
        state.activeFolderId ?? state.folders[0]?.id ?? null;
      await addLink({
        url: parsed.tabs[0].url,
        title: parsed.tabs[0].title,
        folder_id: targetFolderId,
        tags: parsed.tabs[0].tags ?? [],
        status: LinkStatus.UNREAD,
      });
      return true;
    },
    [
      t.board.defaultNewGroupName,
      updateFolder,
      addLink,
      addLinksBatchToFolder,
      createFolderWithLinks,
      importWorkspaceBackup,
      handleCreateGroupFromParsedPayload,
    ]
  );

  useEffect(() => {
    const handleGlobalPaste = (event: ClipboardEvent) => {
      if (document.querySelector('[role="dialog"]')) {
        return;
      }
      const targetEl = resolveEventTargetElement(event.target);
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          (targetEl as HTMLElement).isContentEditable ||
          Boolean(targetEl.closest('[contenteditable="true"]')) ||
          Boolean(targetEl.closest('[role="dialog"]')))
      ) {
        return;
      }
      if (!event.clipboardData) return;

      const rawText = event.clipboardData.getData('text/plain');
      const rawHtml = event.clipboardData.getData('text/html');
      const customJson = event.clipboardData.getData(
        'application/x-tabflow-tabgroup'
      );
      if (!rawText && !rawHtml && !customJson) return;

      void (async () => {
        const { parseTabGroupFromTextOrHtml } = await import(
          '@/lib/tab-group-drop'
        );
        const parsed = parseTabGroupFromTextOrHtml(
          rawText,
          rawHtml,
          customJson
        );
        if (!parsed.backup && parsed.tabs.length === 0) return;
        if (
          onOpenImportModal &&
          !parsed.backup &&
          !bookmarkDropAssistRef.current &&
          parsed.tabs.length >= 2
        ) {
          const activeId = useLinkStore.getState().activeFolderId;
          const hasCustomJson = Boolean(customJson.trim());
          onOpenImportModal({
            initialText: hasCustomJson ? customJson : rawText,
            initialHtml: hasCustomJson ? undefined : rawHtml || undefined,
            defaultFolderId:
              activeId && activeId !== '__ungrouped__' ? activeId : null,
          });
          return;
        }
        await populateOrCreateFromParsedPayload(parsed);
      })();
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [populateOrCreateFromParsedPayload, onOpenImportModal]);

  const folderIdSet = useMemo(
    () => new Set(folders.map((f) => f.id)),
    [folders]
  );

  const folderParentPathMap = useMemo(
    () => buildFolderTreeIndex(folders).parentPathById,
    [folders]
  );

  const focusBreadcrumb = useMemo(() => {
    if (!activeFolderId || !folderIdSet.has(activeFolderId)) return [];
    const current = folders.find((f) => f.id === activeFolderId);
    if (!current) return [];
    const ancestors = getFolderAncestors(folders, activeFolderId);
    return [...ancestors, current];
  }, [activeFolderId, folders, folderIdSet]);

  const focusedFolderIdSet = useMemo(() => {
    if (!activeFolderId || !folderIdSet.has(activeFolderId)) return null;
    return getDescendantFolderIds(folders, activeFolderId);
  }, [activeFolderId, folders, folderIdSet]);

  const sortedAllFolders = useMemo(
    () =>
      folders.slice().sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return a.order_index - b.order_index;
      }),
    [folders]
  );

  const sortedBaseGroups = useMemo(
    () =>
      focusedFolderIdSet
        ? sortedAllFolders.filter((f) => focusedFolderIdSet.has(f.id))
        : sortedAllFolders,
    [sortedAllFolders, focusedFolderIdSet]
  );

  const allScopedGroups = useMemo(() => {
    const hasUngroupedLinks =
      !focusedFolderIdSet &&
      filteredLinks.some((l) => !l.folder_id || !folderIdSet.has(l.folder_id));

    if (hasUngroupedLinks) {
      const virtualGroup: Folder = {
        id: '__ungrouped__',
        user_id: 'current',
        name: t.board.ungroupedGroupTitle,
        parent_id: null,
        order_index: sortedBaseGroups.length,
        color: 'blue',
        collapsed: false,
      };
      return [...sortedBaseGroups, virtualGroup];
    }

    return sortedBaseGroups;
  }, [
    sortedBaseGroups,
    focusedFolderIdSet,
    filteredLinks,
    folderIdSet,
    t.board.ungroupedGroupTitle,
  ]);

  // Preserve per-lane entry references when unrelated lanes mutate so React.memo(LaneColumn) holds.
  const [computeGroupedClusters] = useState(createLaneClusterMemoizer);
  const groupedClusterMap = useMemo(
    () => computeGroupedClusters(allScopedGroups, filteredLinks, folderIdSet),
    [computeGroupedClusters, allScopedGroups, filteredLinks, folderIdSet]
  );

  // Auto-hide empty lanes when filters are active (unless user overrides to show all).
  const { visibleGroups, hiddenEmptyLaneCount } = useMemo(() => {
    if (!isBoardFiltered) {
      return { visibleGroups: allScopedGroups, hiddenEmptyLaneCount: 0 };
    }
    const nonEmpty = allScopedGroups.filter(
      (g) => (groupedClusterMap.get(g.id)?.groupLinks.length ?? 0) > 0
    );
    const hiddenCount = Math.max(0, allScopedGroups.length - nonEmpty.length);
    if (showEmptyLanesOverride) {
      return { visibleGroups: allScopedGroups, hiddenEmptyLaneCount: hiddenCount };
    }
    return { visibleGroups: nonEmpty, hiddenEmptyLaneCount: hiddenCount };
  }, [
    allScopedGroups,
    groupedClusterMap,
    isBoardFiltered,
    showEmptyLanesOverride,
  ]);

  useEffect(() => {
    visibleGroupsRef.current = visibleGroups;
  }, [visibleGroups]);

  const listViewLinks = useMemo(() => {
    if (!focusedFolderIdSet) return filteredLinks;
    return filteredLinks.filter(
      (l) => Boolean(l.folder_id && focusedFolderIdSet.has(l.folder_id))
    );
  }, [filteredLinks, focusedFolderIdSet]);

  useEffect(() => {
    setSelectedLinkIds((prev) => {
      if (prev.size === 0) return prev;
      const visibleIds = new Set(listViewLinks.map((l) => l.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visibleIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      if (!changed) return prev;
      const anchor = lastSelectedAnchorRef.current;
      if (next.size === 0 || (anchor && !next.has(anchor.linkId))) {
        lastSelectedAnchorRef.current = null;
      }
      return next;
    });
  }, [listViewLinks]);

  const allFoldersCollapsed = useMemo(
    () =>
      sortedBaseGroups.length > 0 &&
      sortedBaseGroups.every((f) => Boolean(f.collapsed)),
    [sortedBaseGroups]
  );

  useEffect(() => {
    groupedClusterMapRef.current = groupedClusterMap;
  }, [groupedClusterMap]);

  const isSelectionMode = selectedLinkIds.size > 0;

  const [computeLaneSelectedIdMap] = useState(createLaneSelectedIdMemoizer);
  const laneSelectedIdMap = useMemo(
    () => computeLaneSelectedIdMap(selectedLinkIds, groupedClusterMap),
    [computeLaneSelectedIdMap, selectedLinkIds, groupedClusterMap]
  );

  const [computeLaneDuplicateMap] = useState(createLaneDuplicateMapMemoizer);
  const laneDuplicateMap = useMemo(
    () => computeLaneDuplicateMap(duplicateMap, groupedClusterMap),
    [computeLaneDuplicateMap, duplicateMap, groupedClusterMap]
  );

  const isFolderDragEvent = useCallback((e: React.DragEvent<HTMLElement>): boolean => {
    if (draggedFolderIdRef.current) return true;
    const types = Array.from(e.dataTransfer?.types ?? []);
    return types.includes('application/x-tabflow-folder-id');
  }, []);

  const isExternalDragEvent = useCallback(
    (e: React.DragEvent<HTMLElement>): boolean => {
      return !isFolderDragEvent(e) && !getDndActiveLinkId();
    },
    [isFolderDragEvent, getDndActiveLinkId]
  );

  const handleGroupHeaderDragStart = useCallback(
    (e: React.DragEvent<HTMLElement>, group: Folder) => {
      if (group.id === '__ungrouped__' || editingGroupIdRef.current === group.id) {
        e.preventDefault();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.closest('button'))
      ) {
        e.preventDefault();
        return;
      }

      e.stopPropagation();
      setDraggedFolderIdSync(group.id);
      setLinkDropTargetSync(null);
      setDragOverGroupIdSync(null);
      e.dataTransfer.setData('application/x-tabflow-folder-id', group.id);
      e.dataTransfer.setData('text/plain', group.id);
      e.dataTransfer.effectAllowed = 'move';

      const colEl = document.getElementById(`tab-group-col-${group.id}`);
      if (colEl && e.dataTransfer.setDragImage) {
        const rect = colEl.getBoundingClientRect();
        const offsetX = Math.min(
          Math.max(e.clientX - rect.left, 24),
          Math.max(rect.width - 24, 24)
        );
        e.dataTransfer.setDragImage(colEl, offsetX, 20);
      }
    },
    [
      setDraggedFolderIdSync,
      setLinkDropTargetSync,
      setDragOverGroupIdSync,
    ]
  );

  const handleGroupHeaderDragEnd = useCallback(() => {
    setDraggedFolderIdSync(null);
    setFolderDropTargetSync(null);
    setDragOverGroupIdSync(null);
  }, [setDraggedFolderIdSync, setFolderDropTargetSync, setDragOverGroupIdSync]);

  const handleDragOverLink = useCallback(
    (
      e: React.DragEvent<HTMLElement>,
      targetLink: LinkItem,
      groupId: string
    ) => {
      if (isFolderDragEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();

      e.dataTransfer.dropEffect =
        e.dataTransfer.effectAllowed === 'link' ? 'link' : 'copy';

      setDragOverGroupIdSync(groupId);

      // Auto-scroll the vertical tab list when dragging near top/bottom edges
      const tabListEl = e.currentTarget.closest(
        '[data-tab-list-scroll="true"]'
      ) as HTMLElement | null;
      if (tabListEl && tabListEl.scrollHeight > tabListEl.clientHeight) {
        const listRect = tabListEl.getBoundingClientRect();
        const vEdge = 36;
        if (e.clientY - listRect.top < vEdge) {
          tabListEl.scrollTop -= 8;
        } else if (listRect.bottom - e.clientY < vEdge) {
          tabListEl.scrollTop += 8;
        }
      }

      // Auto-scroll the horizontal board when dragging near left/right edges
      if (boardScrollRef.current) {
        const boardRect = boardScrollRef.current.getBoundingClientRect();
        const hEdge = 72;
        if (e.clientX - boardRect.left < hEdge) {
          boardScrollRef.current.scrollLeft -= 14;
        } else if (boardRect.right - e.clientX < hEdge) {
          boardScrollRef.current.scrollLeft += 14;
        }
      }

      const rect = e.currentTarget.getBoundingClientRect();
      const nextPos: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';

      setLinkDropTargetSync({
        linkId: targetLink.id,
        groupId,
        position: nextPos,
      });
    },
    [isFolderDragEvent, setDragOverGroupIdSync, setLinkDropTargetSync]
  );

  const handleDropOnLink = useCallback(
    async (
      e: React.DragEvent<HTMLElement>,
      targetLink: LinkItem,
      targetGroupId: string
    ) => {
      if (getDndActiveLinkId()) return;
      if (isFolderDragEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();

      const rect = e.currentTarget.getBoundingClientRect();
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';

      const resolvedTargetFolderId =
        targetGroupId === '__ungrouped__' ? null : targetGroupId;

      const storeState = useLinkStore.getState();

      setLinkDropTargetSync(null);
      setDragOverGroupIdSync(null);
      setIsExternalBoardDragOver(false);

      const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
      const { parseTabGroupFromDataTransferAsync } = await import(
        '@/lib/tab-group-drop'
      );
      const parsed = await parseTabGroupFromDataTransferAsync(
        dataTransferSnapshot
      );
      if (parsed.backup || parsed.tabs.length > 0) {
        setBookmarkDropAssist(null);
        if (
          parsed.backup ||
          parsed.isStructuredBookmark ||
          Boolean(parsed.groupName) ||
          (parsed.groups && parsed.groups.length > 1)
        ) {
          await handleCreateGroupFromParsedPayload(parsed);
          return;
        }
        const targetFolderIdForDrop =
          resolvedTargetFolderId ?? (storeState.folders[0]?.id ?? null);
        if (parsed.tabs.length === 1) {
          await addLink({
            url: parsed.tabs[0].url,
            title: parsed.tabs[0].title,
            folder_id: targetFolderIdForDrop,
            tags: parsed.tabs[0].tags ?? [],
            status: LinkStatus.UNREAD,
            target_link_id: targetLink.id,
            position,
          });
        } else if (targetFolderIdForDrop) {
          await addLinksBatchToFolder(
            targetFolderIdForDrop,
            parsed.tabs.map((tab) => ({
              url: tab.url,
              title: tab.title,
              tags: tab.tags ?? [],
              status: LinkStatus.UNREAD,
            }))
          );
        } else {
          await handleCreateGroupFromParsedPayload(parsed);
        }
        return;
      }

      await handleEmptyBookmarkFolderDrop(parsed.groupName, null);
    },
    [
      getDndActiveLinkId,
      isFolderDragEvent,
      addLink,
      addLinksBatchToFolder,
      handleCreateGroupFromParsedPayload,
      handleEmptyBookmarkFolderDrop,
      setLinkDropTargetSync,
      setDragOverGroupIdSync,
    ]
  );

  const handleDropOnGroup = useCallback(
    async (e: React.DragEvent<HTMLElement>, targetFolderId: string) => {
      if (getDndActiveLinkId()) return;
      e.preventDefault();
      e.stopPropagation();
      setIsExternalBoardDragOver(false);

      const sourceFolderId =
        e.dataTransfer.getData('application/x-tabflow-folder-id') ||
        draggedFolderIdRef.current;

      if (sourceFolderId) {
        const rect = e.currentTarget.getBoundingClientRect();
        const currentFolderDropTarget = folderDropTargetRef.current;
        const position: 'before' | 'after' =
          currentFolderDropTarget?.groupId === targetFolderId
            ? currentFolderDropTarget.position
            : e.clientX < rect.left + rect.width / 2
            ? 'before'
            : 'after';

        setDraggedFolderIdSync(null);
        setFolderDropTargetSync(null);
        setDragOverGroupIdSync(null);

        if (
          targetFolderId !== '__ungrouped__' &&
          sourceFolderId !== targetFolderId
        ) {
          await reorderFolders(sourceFolderId, targetFolderId, position);
        }
        return;
      }

      const resolvedTargetFolderId =
        targetFolderId === '__ungrouped__' ? null : targetFolderId;

      const storeState = useLinkStore.getState();
      const currentLinkDropTarget = linkDropTargetRef.current;
      const activeTargetForLane =
        currentLinkDropTarget?.groupId === targetFolderId
          ? currentLinkDropTarget
          : null;

      setLinkDropTargetSync(null);
      setDragOverGroupIdSync(null);

      const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
      const { parseTabGroupFromDataTransferAsync } = await import(
        '@/lib/tab-group-drop'
      );
      const parsed = await parseTabGroupFromDataTransferAsync(
        dataTransferSnapshot
      );
      if (parsed.backup || parsed.tabs.length > 0) {
        setBookmarkDropAssist(null);
        if (
          parsed.backup ||
          parsed.isStructuredBookmark ||
          Boolean(parsed.groupName) ||
          (parsed.groups && parsed.groups.length > 1)
        ) {
          await handleCreateGroupFromParsedPayload(parsed);
          return;
        }
        const targetFolderIdForDrop =
          resolvedTargetFolderId ?? (storeState.folders[0]?.id ?? null);
        if (parsed.tabs.length === 1 && activeTargetForLane) {
          await addLink({
            url: parsed.tabs[0].url,
            title: parsed.tabs[0].title,
            folder_id: targetFolderIdForDrop,
            tags: parsed.tabs[0].tags ?? [],
            status: LinkStatus.UNREAD,
            target_link_id: activeTargetForLane.linkId,
            position: activeTargetForLane.position,
          });
        } else if (targetFolderIdForDrop) {
          await addLinksBatchToFolder(
            targetFolderIdForDrop,
            parsed.tabs.map((tab) => ({
              url: tab.url,
              title: tab.title,
              tags: tab.tags ?? [],
              status: LinkStatus.UNREAD,
            }))
          );
        } else if (parsed.tabs.length === 1) {
          await addLink({
            url: parsed.tabs[0].url,
            title: parsed.tabs[0].title,
            folder_id: null,
            tags: parsed.tabs[0].tags ?? [],
            status: LinkStatus.UNREAD,
          });
        } else {
          await handleCreateGroupFromParsedPayload(parsed);
        }
        return;
      }

      await handleEmptyBookmarkFolderDrop(
        parsed.groupName,
        resolvedTargetFolderId
      );
    },
    [
      getDndActiveLinkId,
      addLink,
      addLinksBatchToFolder,
      reorderFolders,
      handleCreateGroupFromParsedPayload,
      handleEmptyBookmarkFolderDrop,
      setDraggedFolderIdSync,
      setFolderDropTargetSync,
      setLinkDropTargetSync,
      setDragOverGroupIdSync,
    ]
  );

  const handleFocusGroup = useCallback((groupId: string) => {
    if (groupId !== '__ungrouped__') {
      scrollToBoardColumn(groupId);
    }
  }, []);

  const handleLaneDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>, groupId: string) => {
      e.preventDefault();
      if (isFolderDragEvent(e)) {
        e.dataTransfer.dropEffect = 'move';
        if (
          groupId !== '__ungrouped__' &&
          draggedFolderIdRef.current !== groupId
        ) {
          const rect = e.currentTarget.getBoundingClientRect();
          const nextPos: 'before' | 'after' =
            e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
          setFolderDropTargetSync({ groupId, position: nextPos });
        }
        return;
      }
      setDragOverGroupIdSync(groupId);
    },
    [isFolderDragEvent, setFolderDropTargetSync, setDragOverGroupIdSync]
  );

  const handleLaneDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>, groupId: string) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        if (dragOverGroupIdRef.current === groupId) {
          setDragOverGroupIdSync(null);
        }
        if (folderDropTargetRef.current?.groupId === groupId) {
          setFolderDropTargetSync(null);
        }
        if (linkDropTargetRef.current?.groupId === groupId) {
          setLinkDropTargetSync(null);
        }
      }
    },
    [setDragOverGroupIdSync, setFolderDropTargetSync, setLinkDropTargetSync]
  );

  const handleTabListDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>, groupId: string) => {
      e.preventDefault();
      if (isFolderDragEvent(e)) {
        return;
      }
      setDragOverGroupIdSync(groupId);
      // If hovering the empty area of the scroll container itself (not on a specific link card),
      // clear any stale card drop target from another lane
      if (
        e.target === e.currentTarget &&
        linkDropTargetRef.current &&
        linkDropTargetRef.current.groupId !== groupId
      ) {
        setLinkDropTargetSync(null);
      }
    },
    [isFolderDragEvent, setDragOverGroupIdSync, setLinkDropTargetSync]
  );

  const handleStartEditingGroup = useCallback((groupId: string) => {
    if (groupId === '__ungrouped__') return;
    editingGroupIdRef.current = groupId;
    setEditingGroupId(groupId);
  }, []);

  const handleCommitGroupName = useCallback(
    (groupId: string, nextName: string) => {
      if (groupId === '__ungrouped__') return;
      const trimmed = sanitizeFolderNameInput(nextName);
      const current = useLinkStore
        .getState()
        .folders.find((f) => f.id === groupId);
      if (editingGroupIdRef.current === groupId) {
        editingGroupIdRef.current = null;
      }
      setEditingGroupId((prev) => (prev === groupId ? null : prev));
      if (!trimmed || !current || trimmed === current.name) return;
      void updateFolder(groupId, { name: trimmed });
    },
    [updateFolder]
  );

  const handleCancelEditingGroup = useCallback((groupId: string) => {
    if (editingGroupIdRef.current === groupId) {
      editingGroupIdRef.current = null;
    }
    setEditingGroupId((prev) => (prev === groupId ? null : prev));
  }, []);

  const handleToggleActionsMenu = useCallback((groupId: string) => {
    setOpenActionsMenuId((prev) => (prev === groupId ? null : groupId));
  }, []);

  const handleClosePopovers = useCallback(() => {
    setOpenActionsMenuId(null);
  }, []);

  const handleQuickSaveUrl = useCallback(
    async (url: string, folderId: string) => {
      const created = await addLink({
        url,
        folder_id: folderId === '__ungrouped__' ? null : folderId,
        tags: [],
        status: LinkStatus.UNREAD,
      });
      return Boolean(created);
    },
    [addLink]
  );

  const handleDeleteLink = useCallback(
    (linkId: string) => {
      const state = useLinkStore.getState();
      const targetLink = state.links.find((l) => l.id === linkId);
      const validFolderIds = new Set(state.folders.map((f) => f.id));
      const laneGroupId =
        targetLink?.folder_id && validFolderIds.has(targetLink.folder_id)
          ? targetLink.folder_id
          : '__ungrouped__';
      const laneLinks = sortGroupLinks(
        state.links.filter((l) => {
          const gid =
            l.folder_id && validFolderIds.has(l.folder_id)
              ? l.folder_id
              : '__ungrouped__';
          return gid === laneGroupId;
        })
      );
      const idx = laneLinks.findIndex((l) => l.id === linkId);
      const adjacentLink =
        idx !== -1 ? laneLinks[idx + 1] ?? laneLinks[idx - 1] ?? null : null;

      const cardEl = document.getElementById(`tab-link-card-${linkId}`);
      const shouldMoveFocus = Boolean(
        cardEl &&
          document.activeElement &&
          cardEl.contains(document.activeElement)
      );

      void deleteLink(linkId);

      if (shouldMoveFocus) {
        requestAnimationFrame(() => {
          if (adjacentLink) {
            const nextCard = document.getElementById(
              `tab-link-card-${adjacentLink.id}`
            );
            const nextFocusTarget =
              nextCard?.querySelector<HTMLElement>('a[href], button') ??
              nextCard;
            if (nextFocusTarget?.isConnected) {
              nextFocusTarget.focus({ preventScroll: true });
              return;
            }
          }
          const fallbackEl =
            document.getElementById(`tab-group-col-${laneGroupId}`) ??
            document.getElementById('workspace-main');
          if (fallbackEl?.isConnected) {
            fallbackEl.focus({ preventScroll: true });
          }
        });
      }
    },
    [deleteLink]
  );

  const handleDropToCreateNewGroup = useCallback(
    async (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsExternalBoardDragOver(false);

      const sourceFolderId =
        e.dataTransfer.getData('application/x-tabflow-folder-id') ||
        draggedFolderIdRef.current;
      if (sourceFolderId) {
        const currentFolders = useLinkStore
          .getState()
          .folders.slice()
          .sort((a, b) => a.order_index - b.order_index);
        const lastFolder = currentFolders[currentFolders.length - 1];
        setDraggedFolderIdSync(null);
        setFolderDropTargetSync(null);
        setDragOverGroupIdSync(null);
        if (lastFolder && lastFolder.id !== sourceFolderId) {
          await reorderFolders(sourceFolderId, lastFolder.id, 'after');
        }
        return;
      }

      setLinkDropTargetSync(null);
      setDragOverGroupIdSync(null);

      const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
      const { parseTabGroupFromDataTransferAsync } = await import(
        '@/lib/tab-group-drop'
      );
      const parsed = await parseTabGroupFromDataTransferAsync(
        dataTransferSnapshot
      );
      if (parsed.backup || parsed.tabs.length > 0) {
        await handleCreateGroupFromParsedPayload(parsed);
        return;
      }

      await handleEmptyBookmarkFolderDrop(parsed.groupName, null);
    },
    [
      reorderFolders,
      handleCreateGroupFromParsedPayload,
      handleEmptyBookmarkFolderDrop,
      setDraggedFolderIdSync,
      setFolderDropTargetSync,
      setLinkDropTargetSync,
      setDragOverGroupIdSync,
    ]
  );

  const handleDropOnEmptyBoard = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverGroupIdSync(null);
    setLinkDropTargetSync(null);
    setIsExternalBoardDragOver(false);

    const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
    const { parseTabGroupFromDataTransferAsync } = await import(
      '@/lib/tab-group-drop'
    );
    const parsed = await parseTabGroupFromDataTransferAsync(
      dataTransferSnapshot
    );
    if (parsed.backup || parsed.tabs.length > 0) {
      await handleCreateGroupFromParsedPayload(parsed);
      return;
    }

    await handleEmptyBookmarkFolderDrop(parsed.groupName, null);
  };

  const handleAssistPasteFromClipboard = async () => {
    try {
      const { parseTabGroupFromTextOrHtml, readClipboardTextAndHtml } =
        await import('@/lib/tab-group-drop');
      const clip = await readClipboardTextAndHtml();
      if (clip && (clip.text.trim() || clip.html?.trim())) {
        const parsed = parseTabGroupFromTextOrHtml(clip.text, clip.html);
        if (parsed.backup || parsed.tabs.length > 0) {
          await populateOrCreateFromParsedPayload(parsed);
          return;
        }
      }
    } catch {
      // Clipboard API permission blocked; fall back to opening Import modal
    }
    if (onOpenImportModal) {
      onOpenImportModal();
    }
  };

  const handleBoardBookmarkFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const { readBookmarkFileText, parseTabGroupFromTextOrHtml } = await import(
      '@/lib/tab-group-drop'
    );
    const loaded = await readBookmarkFileText(file);
    if (!loaded) {
      setErrorMessage(t.storeErrors.backupImportFailed);
      return;
    }
    const parsed = parseTabGroupFromTextOrHtml(
      loaded.text,
      loaded.isHtml ? loaded.text : undefined
    );
    if (parsed.backup || parsed.tabs.length > 0) {
      clearError();
      await populateOrCreateFromParsedPayload(parsed);
      return;
    }
    setErrorMessage(t.chromeImport.errNoValidUrls);
  };

  const executeOpenAllLinks = useCallback(
    (groupLinks: LinkItem[]) => {
      let blockedCount = 0;
      for (const l of groupLinks) {
        const safeUrl = toHttpUrlOrEmpty(l.url);
        if (!safeUrl) continue;
        // Avoid 'noopener,noreferrer' feature string, which forces window.open to return null per WHATWG spec.
        const win = window.open(safeUrl, '_blank');
        if (win) {
          try {
            win.opener = null;
          } catch {
            // Ignore cross-origin opener restrictions.
          }
        } else {
          blockedCount += 1;
        }
      }
      if (blockedCount > 0) {
        notifyPopupsBlocked(blockedCount);
      }
    },
    [notifyPopupsBlocked]
  );

  const handleOpenAllInGroup = useCallback(
    (groupLinks: LinkItem[], groupName: string) => {
      const validLinks = groupLinks.filter((l) =>
        Boolean(toHttpUrlOrEmpty(l.url))
      );
      if (validLinks.length === 0) return;
      if (validLinks.length > OPEN_ALL_CONFIRM_THRESHOLD) {
        const returnFocusEl =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        setPendingOpenAll({ links: validLinks, groupName, returnFocusEl });
        return;
      }
      executeOpenAllLinks(validLinks);
    },
    [executeOpenAllLinks]
  );

  const handleToggleSelectLink = useCallback(
    (
      linkId: string,
      opts: {
        shiftKey: boolean;
        groupId: string;
        orderedIds?: readonly string[];
      }
    ) => {
      setSelectedLinkIds((prev) => {
        const next = new Set(prev);
        const anchor = lastSelectedAnchorRef.current;
        if (opts.shiftKey && anchor && anchor.groupId === opts.groupId) {
          const laneIds =
            opts.orderedIds ??
            groupedClusterMapRef.current.get(opts.groupId)?.itemIds ??
            [];
          const anchorIdx = laneIds.indexOf(anchor.linkId);
          const targetIdx = laneIds.indexOf(linkId);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            for (let i = start; i <= end; i++) {
              next.add(laneIds[i]);
            }
            lastSelectedAnchorRef.current = { linkId, groupId: opts.groupId };
            return next;
          }
        }
        if (next.has(linkId)) {
          next.delete(linkId);
        } else {
          next.add(linkId);
        }
        lastSelectedAnchorRef.current =
          next.size === 0 ? null : { linkId, groupId: opts.groupId };
        return next;
      });
    },
    []
  );

  const handleToggleSelectGroup = useCallback(
    (groupId: string, groupLinks: LinkItem[]) => {
      if (groupLinks.length === 0) return;
      setSelectedLinkIds((prev) => {
        const allSelected = groupLinks.every((l) => prev.has(l.id));
        const next = new Set(prev);
        if (allSelected) {
          for (const l of groupLinks) {
            next.delete(l.id);
          }
          if (next.size === 0) {
            lastSelectedAnchorRef.current = null;
          }
        } else {
          for (const l of groupLinks) {
            next.add(l.id);
          }
          lastSelectedAnchorRef.current = {
            linkId: groupLinks[groupLinks.length - 1].id,
            groupId,
          };
        }
        return next;
      });
    },
    []
  );

  const handleFilterByTag = useCallback(
    (tag: string) => {
      setActiveTags(toggleTagInFilterList(activeTagsRef.current, tag));
    },
    [setActiveTags]
  );

  const handleClearFilters = useCallback(() => {
    setStatusFilter('active');
    setActiveTags([]);
    setTagFilterMode('all');
    updateFacets(() => new Set());
    setShowEmptyLanesOverride(false);
  }, [setStatusFilter, setActiveTags, setTagFilterMode, updateFacets]);

  const handleToggleCollapseLane = useCallback(
    (groupId: string) => {
      if (groupId === '__ungrouped__') return;
      void toggleFolderCollapsed(groupId);
    },
    [toggleFolderCollapsed]
  );

  const handleTogglePinGroup = useCallback(
    (groupId: string) => {
      if (groupId === '__ungrouped__') return;
      void toggleFolderPinned(groupId);
    },
    [toggleFolderPinned]
  );

  const handleToggleCollapseAll = useCallback(() => {
    const nextCollapsed = !allFoldersCollapsed;
    const changingVisible = visibleGroupsRef.current.filter(
      (group) =>
        group.id !== '__ungrouped__' &&
        Boolean(group.collapsed) !== nextCollapsed
    );
    if (changingVisible.length > 1) {
      const nextNonce = collapseWaveNonceRef.current + 1;
      collapseWaveNonceRef.current = nextNonce;
      const stepMs = Math.min(
        COLLAPSE_WAVE_STEP_MS,
        COLLAPSE_WAVE_MAX_SPREAD_MS / (changingVisible.length - 1)
      );
      const activeFolderIds = new Set(
        useLinkStore.getState().folders.map((folder) => folder.id)
      );
      setCollapseWaveByFolderId((prev) => {
        const next = new Map<string, { delayMs: number; nonce: number }>();
        for (const [id, entry] of prev.entries()) {
          if (activeFolderIds.has(id)) {
            next.set(id, entry);
          }
        }
        changingVisible.forEach((group, idx) => {
          next.set(group.id, {
            delayMs: Math.round(idx * stepMs),
            nonce: nextNonce,
          });
        });
        return next;
      });
    }
    void setAllFoldersCollapsed(nextCollapsed);
  }, [allFoldersCollapsed, setAllFoldersCollapsed]);

  const handleCopyUrl = useCallback(
    async (rawUrl: string) => {
      const ok = await copyTextToClipboard(rawUrl);
      if (ok) {
        setBulkNotice({
          id: `url-copy-${Date.now()}`,
          kind: 'url-copied',
        });
      }
    },
    []
  );

  const handleShareGroup = useCallback(
    async (group: Folder, groupLinks: LinkItem[]) => {
      if (groupLinks.length === 0) return;
      const { buildSharePayloadFromGroup, encodeSharePayload } = await import(
        '@/lib/share-codec'
      );
      const payload = buildSharePayloadFromGroup(group, groupLinks);
      const encoded = await encodeSharePayload(payload);
      if (!encoded.ok) {
        if (encoded.reason === 'too_large') {
          setBulkNotice({
            id: `share-too-large-${Date.now()}`,
            kind: 'share-too-large',
          });
        }
        return;
      }
      const shareUrl = `${window.location.origin}/share#${encoded.hash}`;
      const copied = await copyTextToClipboard(shareUrl);
      if (copied) {
        setBulkNotice({
          id: `share-copied-${Date.now()}`,
          kind: 'share-copied',
          groupName: group.name,
        });
      } else {
        setBulkNotice({
          id: `share-copy-failed-${Date.now()}`,
          kind: 'bulk-copy-failed',
        });
      }
    },
    []
  );

  const handleExportGroupMarkdown = useCallback(
    async (group: Folder, groupLinks: LinkItem[]) => {
      if (groupLinks.length === 0) return;
      const {
        buildExportFilename,
        buildMarkdownExport,
        triggerBrowserDownload,
      } = await import('@/lib/workspace-export');
      const md = buildMarkdownExport([group], groupLinks, {
        rootTitle: group.name,
      });
      triggerBrowserDownload(
        md,
        buildExportFilename('markdown', new Date(), group.name),
        'text/markdown;charset=utf-8'
      );
    },
    []
  );

  const handleOpenAndArchive = useCallback(
    (link: LinkItem) => {
      const safeUrl = toHttpUrlOrEmpty(link.url);
      if (!safeUrl) return;
      // Avoid 'noopener,noreferrer' feature string so popup blocking is detectable via !win.
      const win = window.open(safeUrl, '_blank');
      if (!win) {
        notifyPopupsBlocked(1);
        return;
      }
      try {
        win.opener = null;
      } catch {
        // Ignore cross-origin opener restrictions.
      }
      if (link.status !== LinkStatus.ARCHIVED) {
        void updateLink(link.id, { status: LinkStatus.ARCHIVED });
      }
    },
    [notifyPopupsBlocked, updateLink]
  );

  const handleJumpToDuplicate = useCallback(
    (peerLinkId: string, peerFolderId: string | null) => {
      const state = useLinkStore.getState();
      if (state.activeFolderId) {
        const focused = getDescendantFolderIds(
          state.folders,
          state.activeFolderId
        );
        if (!peerFolderId || !focused.has(peerFolderId)) {
          setActiveFolderId(null);
        }
      }
      highlightLink(peerLinkId);
    },
    [highlightLink, setActiveFolderId]
  );

  const handleOpenMobileSheet = useCallback((link: LinkItem) => {
    setMobileSheetLinkId(link.id);
  }, []);

  const handleSortGroup = useCallback(
    async (groupId: string, mode: FolderSortMode) => {
      await sortFolderLinks(groupId, mode);
    },
    [sortFolderLinks]
  );

  const handleMoveFolderStep = useCallback(
    (groupId: string, direction: 'up' | 'down') => {
      if (groupId === '__ungrouped__') return;
      void moveFolderStep(groupId, direction);
    },
    [moveFolderStep]
  );

  const handleReparentFolder = useCallback(
    (groupId: string, targetParentId: string | null) => {
      if (groupId === '__ungrouped__') return;
      void reparentFolder(groupId, targetParentId);
    },
    [reparentFolder]
  );

  const handleNewGroupDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      setDragOverGroupIdSync('__new_group_drop__');
    },
    [setDragOverGroupIdSync]
  );

  const handleNewGroupDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        if (dragOverGroupIdRef.current === '__new_group_drop__') {
          setDragOverGroupIdSync(null);
        }
      }
    },
    [setDragOverGroupIdSync]
  );

  const collectSelectedLinksInBoardOrder = useCallback((): LinkItem[] => {
    const ordered: LinkItem[] = [];
    const seen = new Set<string>();
    for (const group of visibleGroups) {
      const laneLinks = groupedClusterMapRef.current.get(group.id)?.groupLinks;
      if (!laneLinks) continue;
      for (const link of laneLinks) {
        if (selectedLinkIds.has(link.id) && !seen.has(link.id)) {
          seen.add(link.id);
          ordered.push(link);
        }
      }
    }
    if (ordered.length === 0 && selectedLinkIds.size > 0) {
      for (const link of listViewLinks) {
        if (selectedLinkIds.has(link.id) && !seen.has(link.id)) {
          seen.add(link.id);
          ordered.push(link);
        }
      }
    }
    return ordered;
  }, [visibleGroups, listViewLinks, selectedLinkIds]);

  const selectedRemovableTags = useMemo(() => {
    if (selectedLinkIds.size === 0) return [];
    const seen = new Map<string, string>();
    for (const link of links) {
      if (!selectedLinkIds.has(link.id)) continue;
      for (const tag of getVisibleLinkTags(link.tags)) {
        const lower = tag.toLowerCase();
        if (!seen.has(lower)) seen.set(lower, tag);
      }
    }
    return Array.from(seen.values());
  }, [links, selectedLinkIds]);

  const handleBulkOpenSelected = useCallback(() => {
    const selectedLinksList = collectSelectedLinksInBoardOrder();
    if (selectedLinksList.length === 0) return;
    handleOpenAllInGroup(
      selectedLinksList,
      t.bulk.selectedCount(selectedLinksList.length)
    );
  }, [collectSelectedLinksInBoardOrder, handleOpenAllInGroup, t.bulk]);

  const handleBulkCopySelected = useCallback(
    async (format: 'urls' | 'markdown') => {
      const selectedLinksList = collectSelectedLinksInBoardOrder();
      if (selectedLinksList.length === 0) return;
      const formatted =
        format === 'markdown'
          ? formatLinksAsMarkdown(selectedLinksList)
          : formatLinksAsPlainUrls(selectedLinksList);
      const copied = await copyTextToClipboard(formatted);
      clearNotice();
      if (copied) {
        setBulkNotice({
          id: `bulk-copy-${Date.now()}`,
          kind: 'bulk-copied',
          count: selectedLinksList.length,
        });
      } else {
        setBulkNotice({
          id: `bulk-copy-fail-${Date.now()}`,
          kind: 'bulk-copy-failed',
        });
      }
    },
    [collectSelectedLinksInBoardOrder, clearNotice]
  );

  const handleBulkUpdateStatus = useCallback(
    async (status: LinkStatus) => {
      const ids = Array.from(selectedLinkIds);
      if (ids.length === 0 || isBulkMutating) return;
      setIsBulkMutating(true);
      try {
        await bulkUpdateLinksStatus(ids, status);
        handleClearSelection();
      } finally {
        setIsBulkMutating(false);
      }
    },
    [
      selectedLinkIds,
      isBulkMutating,
      bulkUpdateLinksStatus,
      handleClearSelection,
    ]
  );

  const handleBulkAddTag = useCallback(
    async (rawTag: string) => {
      const ids = Array.from(selectedLinkIds);
      const [cleanTag] = sanitizeLinkTags([rawTag]);
      if (ids.length === 0 || !cleanTag || isBulkMutating) return;
      setIsBulkMutating(true);
      try {
        await bulkAddTagToLinks(ids, cleanTag);
        clearNotice();
        setBulkNotice({
          id: `bulk-tag-${Date.now()}`,
          kind: 'bulk-tagged',
          count: ids.length,
          tag: cleanTag,
        });
      } finally {
        setIsBulkMutating(false);
      }
    },
    [selectedLinkIds, isBulkMutating, bulkAddTagToLinks, clearNotice]
  );

  const handleBulkRemoveTag = useCallback(
    async (rawTag: string) => {
      const ids = Array.from(selectedLinkIds);
      const [cleanTag] = sanitizeLinkTags([rawTag]);
      if (ids.length === 0 || !cleanTag || isBulkMutating) return;
      setIsBulkMutating(true);
      try {
        await bulkRemoveTagFromLinks(ids, cleanTag);
        clearNotice();
        setBulkNotice({
          id: `bulk-rm-tag-${Date.now()}`,
          kind: 'bulk-tag-removed',
          count: ids.length,
          tag: cleanTag,
        });
      } finally {
        setIsBulkMutating(false);
      }
    },
    [selectedLinkIds, isBulkMutating, bulkRemoveTagFromLinks, clearNotice]
  );

  const handleBulkMove = useCallback(
    async (targetFolderId: string) => {
      const ids = Array.from(selectedLinkIds);
      if (ids.length === 0 || isBulkMutating) return;
      setIsBulkMutating(true);
      try {
        await bulkMoveLinks(ids, targetFolderId);
        handleClearSelection();
      } finally {
        setIsBulkMutating(false);
      }
    },
    [selectedLinkIds, isBulkMutating, bulkMoveLinks, handleClearSelection]
  );

  const handleBulkDelete = useCallback(async () => {
    const ids = Array.from(selectedLinkIds);
    if (ids.length === 0 || isBulkMutating) return;
    setIsBulkMutating(true);
    try {
      await bulkDeleteLinks(ids);
      handleClearSelection();
    } finally {
      setIsBulkMutating(false);
    }
  }, [selectedLinkIds, isBulkMutating, bulkDeleteLinks, handleClearSelection]);

  const handleDismissNotice = useCallback(() => {
    setBulkNotice(null);
    clearNotice();
  }, [clearNotice]);

  const handleSelectBottomTab = useCallback(
    (groupId: string) => {
      const state = useLinkStore.getState();
      if (state.activeFolderId) {
        const focused = getDescendantFolderIds(
          state.folders,
          state.activeFolderId
        );
        if (!focused.has(groupId)) {
          setActiveFolderId(null);
        }
      }
      requestAnimationFrame(() => scrollToBoardColumn(groupId));
    },
    [setActiveFolderId]
  );

  const handleSelectBottomGroup = useCallback(
    (group: Folder) => {
      if (group.collapsed) {
        void updateFolder(group.id, { collapsed: false });
      }
      handleSelectBottomTab(group.id);
    },
    [updateFolder, handleSelectBottomTab]
  );

  const handleBottomNavDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>, groupId: string) => {
      e.preventDefault();
      setDragOverGroupIdSync(groupId);
    },
    [setDragOverGroupIdSync]
  );

  const handleBottomNavDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>, groupId: string) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        if (dragOverGroupIdRef.current === groupId) {
          setDragOverGroupIdSync(null);
        }
      }
    },
    [setDragOverGroupIdSync]
  );

  const handleScrollBoardBy = (deltaX: number) => {
    scrollContainerBy(boardScrollRef.current, deltaX);
    scrollContainerBy(bottomNavListRef.current, deltaX * 0.5);
  };

  const handleBoardWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || !boardScrollRef.current) return;
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;

    const target = resolveEventTargetElement(e.target);
    const tabListEl = target?.closest(
      '[data-tab-list-scroll="true"]'
    ) as HTMLElement | null;

    if (tabListEl && tabListEl.scrollHeight > tabListEl.clientHeight) {
      return;
    }

    boardScrollRef.current.scrollLeft += e.deltaY;
  };

  const handleBottomNavWheel = (e: React.WheelEvent<HTMLElement>) => {
    if (e.ctrlKey) return;
    e.stopPropagation();
    const delta =
      Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;

    if (boardScrollRef.current) {
      boardScrollRef.current.scrollLeft += delta;
    }
    const navList = bottomNavListRef.current;
    if (navList && navList.scrollWidth > navList.clientWidth) {
      navList.scrollLeft += delta;
    }
  };

  const currentNoticePayload = bulkNotice ?? workspaceNotice;
  const noticeMessage =
    bulkNotice?.kind === 'bulk-copied'
      ? t.bulk.copiedUrlsNotice(bulkNotice.count)
      : bulkNotice?.kind === 'bulk-copy-failed'
      ? t.bulk.copyFailedNotice
      : bulkNotice?.kind === 'bulk-tagged'
      ? t.bulk.taggedNotice(bulkNotice.count, bulkNotice.tag)
      : bulkNotice?.kind === 'bulk-tag-removed'
      ? t.bulk.tagRemovedNotice(bulkNotice.count, bulkNotice.tag)
      : bulkNotice?.kind === 'url-copied'
      ? t.board.copiedUrl
      : bulkNotice?.kind === 'share-copied'
      ? t.lane.shareLinkCopied(bulkNotice.groupName)
      : bulkNotice?.kind === 'share-too-large'
      ? t.lane.shareLinkTooLarge
      : workspaceNotice?.kind === 'link-restored-fallback'
      ? t.board.linkRestoredFallbackNotice(
          workspaceNotice.linkTitle,
          workspaceNotice.folderName
        )
      : workspaceNotice?.kind === 'bulk-import-summary'
      ? t.board.bulkImportSummaryNotice(
          workspaceNotice.addedCount,
          workspaceNotice.skippedCount,
          workspaceNotice.folderName
        )
      : workspaceNotice?.kind === 'backup-imported'
      ? t.board.backupImportedNotice(
          workspaceNotice.addedFolders,
          workspaceNotice.addedLinks,
          workspaceNotice.skippedCount
        )
      : workspaceNotice?.kind === 'popups-blocked'
      ? t.board.popupsBlockedNotice(workspaceNotice.blockedCount)
      : '';

  const noticeViewGroupId =
    workspaceNotice &&
    (workspaceNotice.kind === 'link-restored-fallback' ||
      workspaceNotice.kind === 'bulk-import-summary') &&
    workspaceNotice.folderId
      ? workspaceNotice.folderId
      : null;

  const mobileSheetLink = useMemo(
    () =>
      mobileSheetLinkId
        ? links.find((l) => l.id === mobileSheetLinkId) ?? null
        : null,
    [mobileSheetLinkId, links]
  );

  const formattedRedoShortcutHint = formatShortcutCopy(
    t.board.redoShortcutHint,
    isMac
  );

  const hasActiveNotice = Boolean(currentNoticePayload && noticeMessage);
  const [renderedNotice, setRenderedNotice] = useState<{
    message: string;
    viewGroupId: string | null;
  } | null>(null);
  useEffect(() => {
    if (currentNoticePayload && noticeMessage) {
      setRenderedNotice({
        message: noticeMessage,
        viewGroupId: noticeViewGroupId,
      });
    }
  }, [currentNoticePayload, noticeMessage, noticeViewGroupId]);
  const noticePresence = useAnimatedPresence(hasActiveNotice, 140);
  const activeNotice =
    hasActiveNotice && currentNoticePayload
      ? {
          message: noticeMessage,
          viewGroupId: noticeViewGroupId,
        }
      : renderedNotice;

  const formattedUndoShortcutHint = formatShortcutCopy(
    t.board.undoShortcutHint,
    isMac
  );

  return (
    <div
      onWheel={handleBoardWheel}
      onDragEnterCapture={(e) => {
        if (isExternalDragEvent(e)) {
          if (!isExternalBoardDragOver) {
            setIsExternalBoardDragOver(true);
          }
        }
      }}
      onDragOverCapture={(e) => {
        if (isExternalDragEvent(e)) {
          e.dataTransfer.dropEffect = 'copy';
          if (!isExternalBoardDragOver) {
            setIsExternalBoardDragOver(true);
          }
        } else if (isExternalBoardDragOver) {
          setIsExternalBoardDragOver(false);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsExternalBoardDragOver(false);
          if (
            dragOverGroupIdRef.current === '__empty_board__' ||
            dragOverGroupIdRef.current === '__new_group_drop__'
          ) {
            setDragOverGroupIdSync(null);
          }
        }
      }}
      data-testid="kanban-workspace-container"
      data-drag-over={isExternalBoardDragOver ? 'true' : 'false'}
      data-external-drag-active={isExternalBoardDragOver ? 'true' : 'false'}
      data-has-wallpaper={hasActiveWallpaper ? 'true' : 'false'}
      data-lane-translucent={isLaneTranslucent ? 'true' : 'false'}
      style={laneTransparencyVars as React.CSSProperties | undefined}
      className={`relative flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--tf-canvas)] transition-[background-color,scale] duration-[180ms] ease-out origin-center ${
        isExternalBoardDragOver
          ? 'drag-over scale-[0.994]'
          : ''
      }`}
    >
      <WorkspaceBackgroundLayer />

      {isExternalBoardDragOver && (
        <div
          aria-hidden="true"
          data-testid="board-drop-zone-indicator"
          className="pointer-events-none absolute inset-2 sm:inset-3 z-30 rounded-[var(--tf-radius-lg)] border-2 border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] flex flex-col items-center justify-start pt-3 sm:pt-4 px-3 tf-fade-in"
        >
          <div className="flex items-center gap-3 px-4 py-2.5 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover max-w-xl tf-pop-in">
            <FolderPlus
              className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0 text-left">
              <p className="tf-text-body font-semibold text-[var(--tf-text)] leading-snug">
                {t.board.boardDropZoneTitle}
              </p>
              <p className="tf-text-sm text-[var(--tf-text-secondary)] leading-snug mt-0.5">
                {t.board.boardDropZoneSubtitle}
              </p>
            </div>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className={`relative z-10 mx-3 sm:mx-6 mt-3 sm:mt-4 px-3.5 py-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-danger-border)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 tf-text-sm text-[var(--tf-text)] shrink-0 ${
            hasActiveWallpaper
              ? 'bg-[var(--tf-elevated)] tf-popover'
              : 'bg-[var(--tf-danger-soft)]'
          }`}
        >
          <span className="min-w-0 flex-1 font-medium">{errorMessage}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {cloudSyncStatus === 'paused' && (
              <button
                type="button"
                data-testid="banner-retry-sync-btn"
                onClick={() => {
                  void reconnectCloudSync();
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-danger-border)] bg-[var(--tf-elevated)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-semibold transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.auth.retrySyncBtn}</span>
              </button>
            )}
            <button
              type="button"
              onClick={clearError}
              aria-label={t.board.dismissErrorAria}
              className="min-w-[44px] min-h-[44px] -my-2 -mr-2 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-2 touch:-mr-2 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] transition-colors duration-150 ease-out tf-press shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {bookmarkDropAssist && (
        <div
          role="status"
          aria-live="polite"
          data-testid="bookmark-folder-drop-assist-banner"
          className="relative z-10 mx-3 sm:mx-6 mt-3 sm:mt-4 px-3.5 py-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 tf-text-sm shrink-0"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <FolderPlus
              className="w-4 h-4 shrink-0 mt-0.5 text-[var(--tf-text-secondary)]"
              aria-hidden="true"
            />
            <div className="space-y-1 min-w-0">
              <p className="font-semibold leading-snug text-[var(--tf-text)]">
                {t.board.bookmarkFolderDropAssistTitle(
                  folders.find((f) => f.id === bookmarkDropAssist.folderId)
                    ?.name || bookmarkDropAssist.folderName
                )}
              </p>
              <p className="tf-text-sm text-[var(--tf-text-secondary)] leading-relaxed max-w-[65ch]">
                {formatShortcutCopy(
                  t.board.bookmarkFolderDropAssistDesc,
                  isMac
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={boardBookmarkFileInputRef}
              type="file"
              accept=".html,.htm,.json,.txt,.md"
              onChange={handleBoardBookmarkFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleAssistPasteFromClipboard}
              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
            >
              <ClipboardPaste
                className="w-3.5 h-3.5 shrink-0 text-[var(--tf-text-muted)]"
                aria-hidden="true"
              />
              <span>
                {formatShortcutCopy(
                  t.board.bookmarkFolderDropPasteBtn,
                  isMac
                )}
              </span>
            </button>
            <button
              type="button"
              onClick={() => boardBookmarkFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
            >
              <Upload
                className="w-3.5 h-3.5 shrink-0 text-[var(--tf-text-muted)]"
                aria-hidden="true"
              />
              <span>{t.board.bookmarkFolderDropUploadBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setBookmarkDropAssist(null)}
              aria-label={t.board.dismissNoticeAria}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {(links.length > 0 ||
        archivedBadgeCount > 0 ||
        isBoardFiltered ||
        focusBreadcrumb.length > 0) && (
        <BoardFilterBar
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          statusCounts={statusCounts}
          archivedBadgeCount={archivedBadgeCount}
          activeFacets={activeFacets}
          onToggleFacet={handleToggleFacet}
          facetCounts={facetCounts}
          activeTags={activeTags}
          tagFilterMode={tagFilterMode}
          onRemoveTagFilter={handleRemoveTagFilter}
          onToggleTagFilterMode={handleToggleTagFilterMode}
          isTagExplorerOpen={isTagExplorerOpen}
          onToggleTagExplorer={handleToggleTagExplorer}
          tagCount={availableWorkspaceTags.length}
          isAnyFilterActive={isBoardFiltered}
          onClearAllFilters={handleClearFilters}
          focusBreadcrumb={focusBreadcrumb}
          onSelectFocusFolder={setActiveFolderId}
          hiddenEmptyLaneCount={hiddenEmptyLaneCount}
          showEmptyLanesOverride={showEmptyLanesOverride}
          onToggleShowEmptyLanes={handleToggleShowEmptyLanes}
          hasFolders={sortedBaseGroups.length > 0}
          allFoldersCollapsed={allFoldersCollapsed}
          onToggleCollapseAll={handleToggleCollapseAll}
          enrichmentProgress={enrichmentProgress}
          onCancelEnrichment={cancelEnrichment}
          onOpenHygieneStudio={onOpenHygieneStudio}
        />
      )}

      {isTagExplorerOpen && availableWorkspaceTags.length > 0 && (
        <TagExplorerBar
          tags={availableWorkspaceTags}
          activeTags={activeTags}
          tagFilterMode={tagFilterMode}
          onToggleTag={handleFilterByTag}
          onTagFilterModeChange={setTagFilterMode}
          onOpenTagManager={
            onOpenHygieneStudio
              ? () => onOpenHygieneStudio('tags')
              : undefined
          }
          onClose={handleCloseTagExplorer}
        />
      )}

      {viewMode === 'list' && !isLoading && !cloudLoadFailed ? (
        <BoardListView
          links={listViewLinks}
          folders={folders}
          groupStyles={groupStyles}
          duplicateMap={duplicateMap}
          highlightedLinkId={highlightedLinkId}
          selectedLinkIds={selectedLinkIds}
          isSelectionMode={isSelectionMode}
          activeTagKeys={activeTagKeys}
          onUpdateLinkMeta={updateLink}
          onDeleteLink={handleDeleteLink}
          onToggleSelectLink={handleToggleSelectLink}
          onFilterByTag={handleFilterByTag}
          onEditLink={onEditLink}
          onFocusFolder={setActiveFolderId}
          onJumpToDuplicate={handleJumpToDuplicate}
          onCopyUrl={handleCopyUrl}
          onOpenAndArchive={handleOpenAndArchive}
          onClearFilters={handleClearFilters}
          isFiltered={isBoardFiltered}
        />
      ) : (
        <div
          ref={boardScrollRef}
          data-testid="kanban-board-drop-area"
          data-drag-over={isExternalBoardDragOver ? 'true' : 'false'}
          onDragOver={(e) => {
            e.preventDefault();
            if (boardScrollRef.current) {
              const boardRect = boardScrollRef.current.getBoundingClientRect();
              const edgeThreshold = 72;
              if (e.clientX - boardRect.left < edgeThreshold) {
                boardScrollRef.current.scrollLeft -= 14;
              } else if (boardRect.right - e.clientX < edgeThreshold) {
                boardScrollRef.current.scrollLeft += 14;
              }
            }
            if (isFolderDragEvent(e)) {
              return;
            }
            if (visibleGroups.length === 0) {
              setDragOverGroupIdSync('__empty_board__');
            } else if (e.target === e.currentTarget) {
              setDragOverGroupIdSync('__new_group_drop__');
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              if (
                dragOverGroupIdRef.current === '__empty_board__' ||
                dragOverGroupIdRef.current === '__new_group_drop__'
              ) {
                setDragOverGroupIdSync(null);
              }
            }
          }}
          onDrop={(e) => {
            setIsExternalBoardDragOver(false);
            const sourceFolderId =
              e.dataTransfer.getData('application/x-tabflow-folder-id') ||
              draggedFolderIdRef.current;
            if (sourceFolderId) {
              e.preventDefault();
              const currentFolderDropTarget = folderDropTargetRef.current;
              setDraggedFolderIdSync(null);
              setFolderDropTargetSync(null);
              setDragOverGroupIdSync(null);
              if (
                currentFolderDropTarget &&
                sourceFolderId !== currentFolderDropTarget.groupId
              ) {
                void reorderFolders(
                  sourceFolderId,
                  currentFolderDropTarget.groupId,
                  currentFolderDropTarget.position
                );
              }
              return;
            }
            if (visibleGroups.length === 0) {
              void handleDropOnEmptyBoard(e);
              return;
            }
            void handleDropToCreateNewGroup(e);
          }}
          className={`relative z-10 px-3 pt-3 sm:px-4 sm:pt-4 lg:px-6 lg:pt-5 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-[calc(5.5rem+env(safe-area-inset-bottom))] flex-1 flex flex-row gap-3 sm:gap-4 lg:gap-5 items-start overflow-x-auto overflow-y-hidden min-h-0 transition-colors duration-150 ease-out ${
            isExternalBoardDragOver ? 'drag-over' : ''
          }`}
        >
          {isLoading && visibleGroups.length === 0 && (
            <div
              role="status"
              aria-busy="true"
              aria-label={t.auth.loading}
              className="flex flex-row gap-3 sm:gap-4 lg:gap-5 w-full"
            >
              <span className="sr-only">{t.auth.loading}</span>
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  className="w-[min(calc(100vw-3.5rem),304px)] sm:w-[276px] md:w-[288px] lg:w-[300px] shrink-0 flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border)] bg-[var(--tf-surface)] overflow-hidden animate-pulse"
                >
                  <div className="h-1 w-full bg-[var(--tf-border)]" />
                  <div className="px-2.5 sm:px-3 py-2 border-b border-[var(--tf-border)] flex items-center justify-between gap-2">
                    <div className="h-5 md:h-[var(--tf-ctl-sm)] w-28 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)]" />
                    <div className="h-5 w-10 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)]/70" />
                  </div>
                  <div
                    className={`p-2 ${
                      cardDensity === 'compact'
                        ? 'space-y-1 md:space-y-0.5 touch:space-y-1'
                        : 'space-y-1'
                    }`}
                  >
                    <div
                      className={`${
                        cardDensity === 'compact' ? 'h-9' : 'h-12'
                      } rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)]`}
                    />
                    <div
                      className={`${
                        cardDensity === 'compact' ? 'h-9' : 'h-12'
                      } rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)]`}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {!isLoading && visibleGroups.length === 0 && cloudLoadFailed && (
            <div
              role="alert"
              data-testid="cloud-load-error-state"
              className={`w-full h-full min-h-[240px] flex items-center justify-center rounded-[var(--tf-radius-lg)] border border-dashed transition-colors duration-150 ease-out p-4 sm:p-6 ${
                hasActiveWallpaper
                  ? 'border-transparent bg-transparent'
                  : 'border-[var(--tf-danger-border)] bg-[var(--tf-surface)]/55'
              }`}
            >
              <div
                className={`max-w-md text-center space-y-3.5 ${
                  hasActiveWallpaper
                    ? 'rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover px-5 py-6 sm:px-7 sm:py-7'
                    : ''
                }`}
              >
                <AlertTriangle
                  className="w-6 h-6 mx-auto text-[var(--tf-danger)]"
                  aria-hidden="true"
                />
                <div className="space-y-1.5">
                  <h2 className="tf-heading text-[var(--tf-text)]">
                    {t.board.cloudLoadErrorTitle}
                  </h2>
                  <p className="tf-text-body text-[var(--tf-text-muted)] leading-relaxed max-w-[46ch] mx-auto">
                    {t.board.cloudLoadErrorSubtext}
                  </p>
                </div>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    data-testid="cloud-load-retry-btn"
                    disabled={cloudSyncStatus === 'connecting'}
                    aria-busy={cloudSyncStatus === 'connecting'}
                    onClick={() => {
                      void reconnectCloudSync();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 transition-opacity duration-150 ease-out tf-press whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <IconSwap
                      active={cloudSyncStatus === 'connecting'}
                      className="w-4 h-4 shrink-0"
                      idle={<RefreshCw className="w-4 h-4" />}
                      busy={
                        <Loader2
                          className={
                            cloudSyncStatus === 'connecting'
                              ? 'w-4 h-4 animate-spin'
                              : 'w-4 h-4'
                          }
                        />
                      }
                    />
                    <span>
                      {cloudSyncStatus === 'connecting'
                        ? t.auth.retryingSyncBtn
                        : t.auth.retrySyncBtn}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {!isLoading &&
            visibleGroups.length === 0 &&
            !cloudLoadFailed &&
            links.length > 0 && (
              <div
                data-testid="filtered-empty-board-state"
                className={`w-full h-full min-h-[240px] flex items-center justify-center rounded-[var(--tf-radius-lg)] border border-dashed transition-colors duration-150 ease-out p-4 sm:p-6 ${
                  hasActiveWallpaper
                    ? 'border-transparent bg-transparent'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-surface)]/55'
                }`}
              >
                <div
                  className={`max-w-md text-center space-y-3.5 ${
                    hasActiveWallpaper
                      ? 'rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover px-5 py-6 sm:px-7 sm:py-7'
                      : ''
                  }`}
                >
                  <p className="tf-heading text-[var(--tf-text)]">
                    {t.filters.noMatchingTabs}
                  </p>
                  {isBoardFiltered && (
                    <div className="pt-1 flex justify-center">
                      <button
                        type="button"
                        onClick={handleClearFilters}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold bg-[var(--tf-danger)] text-[var(--tf-danger-fg)] hover:opacity-90 transition-opacity duration-150 ease-out tf-press whitespace-nowrap"
                      >
                        <X className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{t.filters.clearFilters}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

          {!isLoading &&
            visibleGroups.length === 0 &&
            !cloudLoadFailed &&
            links.length === 0 && (
              <div
                data-testid="empty-board-state"
                className={`w-full h-full min-h-[240px] flex items-center justify-center rounded-[var(--tf-radius-lg)] border border-dashed transition-colors duration-150 ease-out p-4 sm:p-6 ${
                  dragOverGroupId === '__empty_board__'
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                    : hasActiveWallpaper
                    ? 'border-transparent bg-transparent'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-surface)]/55'
                }`}
              >
                <div
                  className={`max-w-md text-center space-y-3.5 ${
                    hasActiveWallpaper
                      ? 'rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover px-5 py-6 sm:px-7 sm:py-7'
                      : ''
                  }`}
                >
                  <Globe
                    className="w-6 h-6 mx-auto text-[var(--tf-text-muted)]"
                    aria-hidden="true"
                  />
                  <div className="space-y-1.5">
                    <h2 className="tf-heading text-[var(--tf-text)]">
                      {dragOverGroupId === '__empty_board__'
                        ? t.board.dropNewGroupActive
                        : t.board.emptyBoardTitle}
                    </h2>
                    <p className="tf-text-body text-[var(--tf-text-muted)] leading-relaxed max-w-[46ch] mx-auto">
                      {formatShortcutCopy(t.board.emptyBoardSubtext, isMac)}
                    </p>
                  </div>
                  <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenAddModal(LinkStatus.UNREAD)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 transition-opacity duration-150 ease-out tf-press whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{t.board.emptyBoardAddBtn}</span>
                    </button>
                    {onOpenImportModal && (
                      <button
                        type="button"
                        onClick={() => onOpenImportModal()}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
                      >
                        <FolderPlus
                          className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
                          aria-hidden="true"
                        />
                        <span>{t.board.emptyBoardImportBtn}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

          {visibleGroups.map((group) => {
            const colorKey: TabGroupColor = group.color ?? 'blue';
            const style = groupStyles[colorKey] ?? groupStyles.blue;
            const groupCluster = groupedClusterMap.get(group.id);
            const groupLinks = groupCluster?.groupLinks ?? EMPTY_LINKS;
            const groupItemIds = groupCluster?.itemIds ?? EMPTY_IDS;
            const clusteredItems = groupCluster?.items ?? EMPTY_CLUSTER_ITEMS;
            const laneHighlightedLinkId =
              highlightedLinkId && groupCluster?.itemIdSet.has(highlightedLinkId)
                ? highlightedLinkId
                : null;
            const activeGroupDropLinkId =
              linkDropTarget?.groupId === group.id ? linkDropTarget.linkId : null;
            const activeGroupDropPosition =
              linkDropTarget?.groupId === group.id
                ? linkDropTarget.position
                : null;
            const isDropTarget = dragOverGroupId === group.id;
            const isDraggingThisGroup = draggedFolderId === group.id;
            const reorderPosition =
              folderDropTarget?.groupId === group.id &&
              draggedFolderId !== group.id
                ? folderDropTarget.position
                : null;
            const collapseWave = collapseWaveByFolderId.get(group.id);

            return (
              <LaneColumn
                key={group.id}
                group={group}
                parentPath={folderParentPathMap.get(group.id) ?? null}
                style={style}
                groupStyles={groupStyles}
                groupLinks={groupLinks}
                groupItemIds={groupItemIds}
                clusteredItems={clusteredItems}
                cardDensity={cardDensity}
                isLoading={isLoading}
                isFiltered={isBoardFiltered}
                activeTagKeys={activeTagKeys}
                isFocused={activeFolderId === group.id}
                isDropTarget={isDropTarget}
                isDraggingThisGroup={isDraggingThisGroup}
                reorderPosition={reorderPosition}
                isEditingName={editingGroupId === group.id}
                isActionsMenuOpen={openActionsMenuId === group.id}
                collapseWaveDelayMs={collapseWave?.delayMs ?? 0}
                collapseWaveNonce={collapseWave?.nonce ?? 0}
                laneHighlightedLinkId={laneHighlightedLinkId}
                selectedLinkIds={
                  laneSelectedIdMap.get(group.id) ?? EMPTY_SELECTED_IDS
                }
                isSelectionMode={isSelectionMode}
                duplicateMap={
                  laneDuplicateMap.get(group.id) ?? EMPTY_DUPLICATE_MAP
                }
                activeGroupDropLinkId={activeGroupDropLinkId}
                activeGroupDropPosition={activeGroupDropPosition}
                onFocusGroup={handleFocusGroup}
                onDragOverLane={handleLaneDragOver}
                onDragLeaveLane={handleLaneDragLeave}
                onDropOnLane={handleDropOnGroup}
                onDragOverTabList={handleTabListDragOver}
                onHeaderDragStart={handleGroupHeaderDragStart}
                onHeaderDragEnd={handleGroupHeaderDragEnd}
                onStartEditingGroup={handleStartEditingGroup}
                onCommitGroupName={handleCommitGroupName}
                onCancelEditingGroup={handleCancelEditingGroup}
                onToggleCollapse={handleToggleCollapseLane}
                onTogglePinGroup={handleTogglePinGroup}
                onToggleActionsMenu={handleToggleActionsMenu}
                onClosePopovers={handleClosePopovers}
                onOpenAddModal={onOpenAddModal}
                onOpenImportModal={onOpenImportModal}
                onOpenAllInGroup={handleOpenAllInGroup}
                onSortGroup={handleSortGroup}
                onMoveFolderStep={handleMoveFolderStep}
                onReparentFolder={handleReparentFolder}
                onShareGroup={handleShareGroup}
                onExportGroupMarkdown={handleExportGroupMarkdown}
                onQuickSaveUrl={handleQuickSaveUrl}
                onUpdateLinkMeta={updateLink}
                onDeleteLink={handleDeleteLink}
                onToggleSelectLink={handleToggleSelectLink}
                onToggleSelectGroup={handleToggleSelectGroup}
                onFilterByTag={handleFilterByTag}
                onClearFilters={handleClearFilters}
                onEditLink={onEditLink}
                onJumpToDuplicate={handleJumpToDuplicate}
                onCopyUrl={handleCopyUrl}
                onOpenAndArchive={handleOpenAndArchive}
                onOpenMobileSheet={handleOpenMobileSheet}
                onDragOverLink={handleDragOverLink}
                onDropOnLink={handleDropOnLink}
              />
            );
          })}

          {!isLoading && visibleGroups.length > 0 && !focusedFolderIdSet && (
            <NewGroupDropZone
              isNativeDragOver={dragOverGroupId === '__new_group_drop__'}
              hasActiveWallpaper={hasActiveWallpaper}
              isImportingGroup={isImportingGroup}
              onDragOver={handleNewGroupDragOver}
              onDragLeave={handleNewGroupDragLeave}
              onDrop={handleDropToCreateNewGroup}
              onOpenImportModal={onOpenImportModal}
            />
          )}
        </div>
      )}

      {/* Dedicated Undo/Redo toast — never clobbered by non-destructive info notices */}
      {undoToast && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-3 sm:px-4 ${
            isSelectionMode
              ? 'bottom-[calc(7.5rem+env(safe-area-inset-bottom))] sm:bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
              : folders.length > 0
              ? 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
              : 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-[calc(1.25rem+env(safe-area-inset-bottom))]'
          }`}
        >
          <div
            role="status"
            aria-live="polite"
            data-testid="unified-undo-toast"
            className="pointer-events-auto max-w-[min(calc(100vw-1.5rem),560px)] px-3.5 py-2 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover flex items-center justify-between gap-3 tf-text-sm origin-bottom tf-pop-in"
          >
            <span className="font-medium leading-snug line-clamp-2 min-w-0">
              {undoToast.kind === 'undone'
                ? t.board.undoneNotice(undoToast.label)
                : undoToast.kind === 'redone'
                ? t.board.redoneNotice(undoToast.label)
                : undoToast.label}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {undoToast.kind === 'undone' ? (
                <button
                  type="button"
                  data-testid="unified-redo-btn"
                  title={formattedRedoShortcutHint}
                  onClick={() => {
                    void executeUnifiedRedo();
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-semibold text-[var(--tf-text)] tf-press whitespace-nowrap"
                >
                  <span>{t.board.redoBtn}</span>
                  <span className="hidden sm:inline font-normal text-[var(--tf-text-muted)]">
                    {formattedRedoShortcutHint}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="unified-undo-btn"
                  title={formattedUndoShortcutHint}
                  onClick={() => {
                    void executeUnifiedUndo();
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-semibold text-[var(--tf-text)] tf-press whitespace-nowrap"
                >
                  <span>{t.board.undoBtn}</span>
                  <span className="hidden sm:inline font-normal text-[var(--tf-text-muted)]">
                    {formattedUndoShortcutHint}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={dismissUndoToast}
                aria-label={t.board.dismissNoticeAria}
                className="min-w-[44px] min-h-[44px] -my-2 -mr-2 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-2 touch:-mr-2 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {noticePresence.shouldRender && activeNotice && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-3 sm:px-4 ${
            undoToast
              ? 'bottom-[calc(8.75rem+env(safe-area-inset-bottom))] md:bottom-[calc(8rem+env(safe-area-inset-bottom))]'
              : isSelectionMode
              ? 'bottom-[calc(7.5rem+env(safe-area-inset-bottom))] sm:bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
              : folders.length > 0
              ? 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
              : 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-[calc(1.25rem+env(safe-area-inset-bottom))]'
          }`}
        >
          <div
            role="status"
            aria-live="polite"
            aria-hidden={noticePresence.isClosing || undefined}
            inert={noticePresence.isClosing}
            data-testid="workspace-notice-banner"
            data-state={noticePresence.dataState}
            onAnimationEnd={noticePresence.handleAnimationEnd}
            className={`pointer-events-auto max-w-[min(calc(100vw-1.5rem),540px)] px-3.5 py-2 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover flex items-center justify-between gap-3 tf-text-sm origin-bottom ${
              noticePresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Info
                className="w-4 h-4 shrink-0 text-[var(--tf-text-secondary)]"
                aria-hidden="true"
              />
              <span className="font-medium leading-snug line-clamp-2">
                {activeNotice.message}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {activeNotice.viewGroupId && (
                <button
                  type="button"
                  onClick={() => {
                    if (noticePresence.isClosing || !activeNotice.viewGroupId) {
                      return;
                    }
                    handleSelectBottomTab(activeNotice.viewGroupId);
                  }}
                  className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 touch:px-3 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-semibold text-[var(--tf-text)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
                >
                  {t.board.viewGroupBtn}
                </button>
              )}
              <button
                type="button"
                onClick={handleDismissNotice}
                aria-label={t.board.dismissNoticeAria}
                className="min-w-[44px] min-h-[44px] -my-2 -mr-2 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-2 touch:-mr-2 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {isSelectionMode ? (
        <BulkActionBar
          selectedCount={selectedLinkIds.size}
          folders={folders}
          folderParentPathMap={folderParentPathMap}
          groupStyles={groupStyles}
          availableTags={availableWorkspaceTags}
          removableTags={selectedRemovableTags}
          isBusy={isBulkMutating}
          isViewingArchived={statusFilter === 'archived'}
          onOpenSelected={handleBulkOpenSelected}
          onCopySelected={handleBulkCopySelected}
          onUpdateStatusSelected={handleBulkUpdateStatus}
          onAddTagSelected={handleBulkAddTag}
          onRemoveTagSelected={handleBulkRemoveTag}
          onMoveSelected={handleBulkMove}
          onDeleteSelected={handleBulkDelete}
          onClearSelection={handleClearSelection}
        />
      ) : (
        <BoardBottomNav
          folders={sortedAllFolders}
          activeFolderId={activeFolderId}
          dragOverGroupId={dragOverGroupId}
          groupStyles={groupStyles}
          folderCountById={bottomNavFolderCounts}
          folderParentPathMap={folderParentPathMap}
          bottomNavListRef={bottomNavListRef}
          isMobileDrawerOpen={isMobileDrawerOpen}
          onOpenMobileDrawer={onOpenMobileDrawer}
          mobileDrawerTriggerRef={mobileDrawerTriggerRef}
          onWheel={handleBottomNavWheel}
          onScrollBoardBy={handleScrollBoardBy}
          onSelectGroup={handleSelectBottomGroup}
          onDragOverGroup={handleBottomNavDragOver}
          onDragLeaveGroup={handleBottomNavDragLeave}
          onDropOnGroup={handleDropOnGroup}
        />
      )}

      <MobileLinkSheet
        isOpen={Boolean(mobileSheetLink)}
        link={mobileSheetLink}
        duplicateInfo={
          mobileSheetLink ? duplicateMap.get(mobileSheetLink.id) ?? null : null
        }
        onClose={handleCloseMobileSheet}
        onUpdateLinkMeta={updateLink}
        onDeleteLink={handleDeleteLink}
        onEditLink={onEditLink}
        onCopyUrl={handleCopyUrl}
        onOpenAndArchive={handleOpenAndArchive}
        onJumpToDuplicate={handleJumpToDuplicate}
      />

      <OpenAllConfirmModal
        pendingOpenAll={pendingOpenAll}
        onClose={handleCloseOpenAllModal}
        onConfirm={executeOpenAllLinks}
      />
    </div>
  );
}
