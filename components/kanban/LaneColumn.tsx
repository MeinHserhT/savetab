'use client';

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownAZ,
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardPaste,
  Clock,
  ExternalLink,
  FileText,
  FolderInput,
  Globe,
  MoreVertical,
  Pencil,
  Pin,
  Plus,
  Share2,
  X,
} from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useLinkStore } from '@/store/useLinkStore';
import {
  useWorkspaceDndHasOverLinkInFolder,
  useWorkspaceDndIsOverFolder,
} from '@/components/WorkspaceDndProvider';
import type { DuplicateLinkInfo } from '@/lib/duplicate-highlight';
import {
  MAX_FOLDER_NAME_BYTES,
  buildFolderTreeIndex,
  clusterGroupLinksBySource,
  computeReparentTargets,
  sanitizeFolderNameInput,
  truncateUtf8,
} from '@/lib/kanban-rules';
import {
  Folder,
  FolderSortMode,
  LinkItem,
  LinkStatus,
  TabGroupColor,
} from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import { ColorSwatchPicker } from '@/components/ColorSwatchPicker';
import { EmptyLaneState } from '@/components/EmptyLaneState';
import type { ImportModalPrefill } from '@/components/ChromeTabGroupModal';
import {
  getTabGroupCssVars,
  TabGroupStyleEntry,
} from '@/components/kanban/tab-group-styles';
import { TabCard, TabCardMetaPatch } from '@/components/kanban/TabCard';
import { TabSubGroup } from '@/components/kanban/TabSubGroup';
import {
  computePopoverPosition,
  handleMenuListKeyDown,
  type PopoverPosition,
} from './popover-utils';

const NOOP_SORTING_STRATEGY = () => null;

type CollapsePhase = 'expanded' | 'collapsing' | 'collapsed' | 'expanding';

const LANE_COLLAPSE_MS = 220;
const LANE_EXPAND_MS = 250;
const LANE_SPINE_ENTER_MS = 220;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface LaneActionsMenuBodyProps {
  group: Folder;
  isVirtualUngrouped: boolean;
  groupLinks: LinkItem[];
  selectedLinkIds: ReadonlySet<string>;
  isSelectionMode: boolean;
  groupStyles?: Record<TabGroupColor, TabGroupStyleEntry>;
  actionsTriggerRef: React.RefObject<HTMLButtonElement | null>;
  onClosePopovers: () => void;
  onStartEditingGroup: (groupId: string) => void;
  onToggleCollapse?: (groupId: string) => void;
  onTogglePinGroup?: (groupId: string) => void;
  onOpenAddModal: (defaultStatus?: LinkStatus, defaultFolderId?: string) => void;
  onOpenImportModal?: (prefill?: ImportModalPrefill) => void;
  onOpenAllInGroup: (groupLinks: LinkItem[], groupName: string) => void;
  onToggleSelectGroup: (groupId: string, groupLinks: LinkItem[]) => void;
  onSortGroup?: (groupId: string, mode: FolderSortMode) => void;
  onMoveFolderStep?: (groupId: string, direction: 'up' | 'down') => void;
  onReparentFolder?: (groupId: string, targetParentId: string | null) => void;
  onShareGroup?: (group: Folder, groupLinks: LinkItem[]) => void;
  onExportGroupMarkdown?: (group: Folder, groupLinks: LinkItem[]) => void;
  onReparentListToggle?: () => void;
}

/** Mounted only while the lane actions popover is open so folder subscriptions never break React.memo on closed lanes. */
function LaneActionsMenuBody({
  group,
  isVirtualUngrouped,
  groupLinks,
  selectedLinkIds,
  isSelectionMode,
  groupStyles,
  actionsTriggerRef,
  onClosePopovers,
  onStartEditingGroup,
  onToggleCollapse,
  onTogglePinGroup,
  onOpenAddModal,
  onOpenImportModal,
  onOpenAllInGroup,
  onToggleSelectGroup,
  onSortGroup,
  onMoveFolderStep,
  onReparentFolder,
  onShareGroup,
  onExportGroupMarkdown,
  onReparentListToggle,
}: LaneActionsMenuBodyProps) {
  const t = useLanguageStore((s) => s.t);
  const allFolders = useLinkStore((s) => s.folders);
  const [showReparentList, setShowReparentList] = useState(false);

  const restoreTriggerFocusAsync = useCallback(() => {
    requestAnimationFrame(() => {
      if (actionsTriggerRef.current?.isConnected) {
        actionsTriggerRef.current.focus();
      }
    });
  }, [actionsTriggerRef]);

  const allLaneLinksSelected =
    groupLinks.length > 0 && groupLinks.every((l) => selectedLinkIds.has(l.id));

  const { canMoveLeft, canMoveRight, reparentCandidates } = useMemo(() => {
    if (isVirtualUngrouped) {
      return { canMoveLeft: false, canMoveRight: false, reparentCandidates: [] };
    }
    const tree = buildFolderTreeIndex(allFolders);
    const parentKey =
      group.parent_id && tree.byId.has(group.parent_id)
        ? group.parent_id
        : null;
    const siblings = tree.childrenByParent.get(parentKey) ?? [];
    const currentIdx = siblings.findIndex((f) => f.id === group.id);
    const candidates = computeReparentTargets(tree, group);

    return {
      canMoveLeft: currentIdx > 0,
      canMoveRight: currentIdx !== -1 && currentIdx < siblings.length - 1,
      reparentCandidates: candidates,
    };
  }, [allFolders, group, isVirtualUngrouped]);

  const itemClass =
    'w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] disabled:opacity-50 rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press whitespace-nowrap';

  return (
    <>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          // Restore focus to trigger before opening AddLinkModal so it returns focus cleanly.
          actionsTriggerRef.current?.focus();
          onClosePopovers();
          onOpenAddModal(
            LinkStatus.UNREAD,
            isVirtualUngrouped ? undefined : group.id
          );
        }}
        className={itemClass}
      >
        <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t.emptyLane.addLink}</span>
      </button>

      {!isVirtualUngrouped && onOpenImportModal && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            // Restore focus to trigger before opening ChromeTabGroupModal so it returns focus cleanly.
            actionsTriggerRef.current?.focus();
            onClosePopovers();
            onOpenImportModal({ defaultFolderId: group.id });
          }}
          className={itemClass}
        >
          <ClipboardPaste className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.lane.extractLinksToGroup}</span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        disabled={groupLinks.length === 0}
        onClick={() => {
          // Restore focus to trigger before closing so any confirmation dialog captures it.
          actionsTriggerRef.current?.focus();
          onClosePopovers();
          onOpenAllInGroup(groupLinks, group.name);
        }}
        className={itemClass}
      >
        <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="tf-tabular">
          {t.board.openAllCount(groupLinks.length)}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid={`lane-select-tabs-btn-${group.id}`}
        disabled={groupLinks.length === 0}
        onClick={() => {
          onClosePopovers();
          onToggleSelectGroup(group.id, groupLinks);
          restoreTriggerFocusAsync();
        }}
        className={itemClass}
      >
        <CheckSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>
          {allLaneLinksSelected
            ? t.lane.deselectAllInGroup
            : isSelectionMode
            ? t.bulk.selectAllInGroup
            : t.bulk.selectTabsMenu}
        </span>
      </button>

      {!isVirtualUngrouped && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid={`lane-rename-btn-${group.id}`}
            onClick={() => {
              onClosePopovers();
              onStartEditingGroup(group.id);
            }}
            className={itemClass}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.sidebar.renameGroupBtn}</span>
          </button>

          {onTogglePinGroup && (
            <button
              type="button"
              role="menuitem"
              data-testid={`lane-menu-pin-btn-${group.id}`}
              onClick={() => {
                onClosePopovers();
                onTogglePinGroup(group.id);
                restoreTriggerFocusAsync();
              }}
              className={itemClass}
            >
              <Pin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {group.pinned ? t.board.unpinGroup : t.board.pinGroup}
              </span>
            </button>
          )}

          {onToggleCollapse && (
            <button
              type="button"
              role="menuitem"
              data-testid={`lane-menu-collapse-btn-${group.id}`}
              onClick={() => {
                onClosePopovers();
                onToggleCollapse(group.id);
              }}
              className={itemClass}
            >
              <ChevronsLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.lane.collapseLane}</span>
            </button>
          )}
        </>
      )}

      {(onShareGroup || onExportGroupMarkdown) && groupLinks.length > 0 && (
        <>
          <div role="separator" className="my-1 h-px bg-[var(--tf-border)]" />
          {onShareGroup && (
            <button
              type="button"
              role="menuitem"
              data-testid={`lane-share-link-${group.id}`}
              onClick={() => {
                onClosePopovers();
                onShareGroup(group, groupLinks);
                restoreTriggerFocusAsync();
              }}
              className={itemClass}
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.lane.shareGroupLink}</span>
            </button>
          )}
          {onExportGroupMarkdown && (
            <button
              type="button"
              role="menuitem"
              data-testid={`lane-export-md-${group.id}`}
              onClick={() => {
                onClosePopovers();
                onExportGroupMarkdown(group, groupLinks);
                restoreTriggerFocusAsync();
              }}
              className={itemClass}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.lane.exportGroupMarkdown}</span>
            </button>
          )}
        </>
      )}

      {onSortGroup && (
        <>
          <div role="separator" className="my-1 h-px bg-[var(--tf-border)]" />
          <div className="px-2.5 py-1 tf-text-sm font-medium text-[var(--tf-text-muted)]">
            {t.lane.sortTabs}
          </div>
          <button
            type="button"
            role="menuitem"
            data-testid={`lane-sort-newest-${group.id}`}
            disabled={groupLinks.length <= 1}
            onClick={() => {
              onClosePopovers();
              onSortGroup(group.id, 'newest');
              restoreTriggerFocusAsync();
            }}
            className={itemClass}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.lane.sortNewest}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid={`lane-sort-title-${group.id}`}
            disabled={groupLinks.length <= 1}
            onClick={() => {
              onClosePopovers();
              onSortGroup(group.id, 'title');
              restoreTriggerFocusAsync();
            }}
            className={itemClass}
          >
            <ArrowDownAZ className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.lane.sortTitleAZ}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid={`lane-sort-domain-${group.id}`}
            disabled={groupLinks.length <= 1}
            onClick={() => {
              onClosePopovers();
              onSortGroup(group.id, 'domain');
              restoreTriggerFocusAsync();
            }}
            className={itemClass}
          >
            <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.lane.sortByDomain}</span>
          </button>
        </>
      )}

      {!isVirtualUngrouped && (onMoveFolderStep || onReparentFolder) && (
        <>
          <div role="separator" className="my-1 h-px bg-[var(--tf-border)]" />
          {onMoveFolderStep && (
            <>
              <button
                type="button"
                role="menuitem"
                data-testid={`lane-move-left-${group.id}`}
                disabled={!canMoveLeft}
                onClick={() => {
                  onClosePopovers();
                  onMoveFolderStep(group.id, 'up');
                  restoreTriggerFocusAsync();
                }}
                className={itemClass}
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.lane.moveGroupLeft}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid={`lane-move-right-${group.id}`}
                disabled={!canMoveRight}
                onClick={() => {
                  onClosePopovers();
                  onMoveFolderStep(group.id, 'down');
                  restoreTriggerFocusAsync();
                }}
                className={itemClass}
              >
                <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.lane.moveGroupRight}</span>
              </button>
            </>
          )}

          {onReparentFolder && (
            <>
              <button
                type="button"
                role="menuitem"
                data-testid={`lane-reparent-toggle-${group.id}`}
                aria-expanded={showReparentList}
                onClick={() => {
                  setShowReparentList((prev) => !prev);
                  onReparentListToggle?.();
                }}
                className={`${itemClass} justify-between`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <FolderInput className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t.lane.moveToParentGroup}</span>
                </span>
                <ChevronRight
                  className={`w-3.5 h-3.5 shrink-0 text-[var(--tf-text-muted)] transition-transform duration-150 ${
                    showReparentList ? 'rotate-90' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {showReparentList && (
                <div
                  data-testid={`lane-reparent-list-${group.id}`}
                  className="ml-2 pl-2 border-l border-[var(--tf-border)] flex flex-col gap-0.5 py-0.5"
                >
                  {group.parent_id !== null && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={`lane-reparent-root-${group.id}`}
                      onClick={() => {
                        onClosePopovers();
                        onReparentFolder(group.id, null);
                        restoreTriggerFocusAsync();
                      }}
                      className={itemClass}
                    >
                      <span className="truncate">{t.lane.moveToRootLevel}</span>
                    </button>
                  )}

                  {reparentCandidates.length > 0 ? (
                    reparentCandidates.map(({ folder: candidate, label }) => {
                      const dotClass =
                        groupStyles?.[candidate.color ?? 'blue']?.dot ??
                        'bg-[var(--tf-accent)]';
                      return (
                        <button
                          key={candidate.id}
                          type="button"
                          role="menuitem"
                          data-testid={`lane-reparent-target-${group.id}-${candidate.id}`}
                          title={label}
                          onClick={() => {
                            onClosePopovers();
                            onReparentFolder(group.id, candidate.id);
                            restoreTriggerFocusAsync();
                          }}
                          className={itemClass}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`}
                          />
                          <span className="truncate max-w-[180px]">{label}</span>
                        </button>
                      );
                    })
                  ) : group.parent_id === null ? (
                    <span className="px-2.5 py-1.5 tf-text-sm text-[var(--tf-text-muted)]">
                      {t.lane.noOtherGroups}
                    </span>
                  ) : null}
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

export interface LaneClusterEntry {
  groupLinks: LinkItem[];
  itemIds: string[];
  itemIdSet: Set<string>;
  items: ReturnType<typeof clusterGroupLinksBySource>['items'];
}

export interface LaneColumnProps {
  group: Folder;
  parentPath?: string | null;
  style: TabGroupStyleEntry;
  groupStyles?: Record<TabGroupColor, TabGroupStyleEntry>;
  groupLinks: LinkItem[];
  groupItemIds: string[];
  clusteredItems: ReturnType<typeof clusterGroupLinksBySource>['items'];
  cardDensity: 'rich' | 'compact';
  isLoading: boolean;
  isFiltered?: boolean;
  activeTagFilter?: string | null;
  isFocused: boolean;
  isDropTarget: boolean;
  isDraggingThisGroup: boolean;
  reorderPosition: 'before' | 'after' | null;
  isEditingName: boolean;
  isColorPickerOpen: boolean;
  isActionsMenuOpen: boolean;
  collapseWaveDelayMs?: number;
  collapseWaveNonce?: number;
  laneHighlightedLinkId: string | null;
  selectedLinkIds: ReadonlySet<string>;
  isSelectionMode: boolean;
  duplicateMap?: ReadonlyMap<string, DuplicateLinkInfo>;
  activeGroupDropLinkId: string | null;
  activeGroupDropPosition: 'before' | 'after' | null;
  onFocusGroup: (groupId: string) => void;
  onDragOverLane: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onDragLeaveLane: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onDropOnLane: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onDragOverTabList: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onHeaderDragStart: (e: React.DragEvent<HTMLElement>, group: Folder) => void;
  onHeaderDragEnd: () => void;
  onStartEditingGroup: (groupId: string) => void;
  onCommitGroupName: (groupId: string, nextName: string) => void;
  onCancelEditingGroup: (groupId: string) => void;
  onToggleCollapse?: (groupId: string) => void;
  onTogglePinGroup?: (groupId: string) => void;
  onToggleColorPicker: (groupId: string) => void;
  onSelectColor: (groupId: string, color: TabGroupColor) => void;
  onToggleActionsMenu: (groupId: string) => void;
  onClosePopovers: () => void;
  onOpenAddModal: (defaultStatus?: LinkStatus, defaultFolderId?: string) => void;
  onOpenImportModal?: (prefill?: ImportModalPrefill) => void;
  onOpenAllInGroup: (groupLinks: LinkItem[], groupName: string) => void;
  onSortGroup?: (groupId: string, mode: FolderSortMode) => void;
  onMoveFolderStep?: (groupId: string, direction: 'up' | 'down') => void;
  onReparentFolder?: (groupId: string, targetParentId: string | null) => void;
  onShareGroup?: (group: Folder, groupLinks: LinkItem[]) => void;
  onExportGroupMarkdown?: (group: Folder, groupLinks: LinkItem[]) => void;
  onQuickSaveUrl: (url: string, folderId: string) => Promise<boolean>;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDeleteLink: (linkId: string) => void;
  onToggleSelectLink: (
    linkId: string,
    opts: { shiftKey: boolean; groupId: string }
  ) => void;
  onToggleSelectGroup: (groupId: string, groupLinks: LinkItem[]) => void;
  onFilterByTag?: (tag: string) => void;
  onClearFilters?: () => void;
  onEditLink?: (link: LinkItem) => void;
  onJumpToDuplicate?: (peerLinkId: string, peerFolderId: string | null) => void;
  onCopyUrl?: (url: string) => void;
  onOpenAndArchive?: (link: LinkItem) => void;
  onOpenMobileSheet?: (link: LinkItem) => void;
  onDragOverLink: (
    e: React.DragEvent<HTMLElement>,
    targetLink: LinkItem,
    groupId: string
  ) => void;
  onDropOnLink: (
    e: React.DragEvent<HTMLElement>,
    targetLink: LinkItem,
    groupId: string
  ) => void;
}

export const LaneColumn = React.memo(function LaneColumn({
  group,
  parentPath,
  style,
  groupStyles,
  groupLinks,
  groupItemIds,
  clusteredItems,
  cardDensity,
  isLoading,
  isFiltered = false,
  activeTagFilter = null,
  isFocused,
  isDropTarget,
  isDraggingThisGroup,
  reorderPosition,
  isEditingName,
  isColorPickerOpen,
  isActionsMenuOpen,
  collapseWaveDelayMs = 0,
  collapseWaveNonce = 0,
  laneHighlightedLinkId,
  selectedLinkIds,
  isSelectionMode,
  duplicateMap,
  activeGroupDropLinkId,
  activeGroupDropPosition,
  onFocusGroup,
  onDragOverLane,
  onDragLeaveLane,
  onDropOnLane,
  onDragOverTabList,
  onHeaderDragStart,
  onHeaderDragEnd,
  onStartEditingGroup,
  onCommitGroupName,
  onCancelEditingGroup,
  onToggleCollapse,
  onTogglePinGroup,
  onToggleColorPicker,
  onSelectColor,
  onToggleActionsMenu,
  onClosePopovers,
  onOpenAddModal,
  onOpenImportModal,
  onOpenAllInGroup,
  onSortGroup,
  onMoveFolderStep,
  onReparentFolder,
  onShareGroup,
  onExportGroupMarkdown,
  onQuickSaveUrl,
  onUpdateLinkMeta,
  onDeleteLink,
  onToggleSelectLink,
  onToggleSelectGroup,
  onFilterByTag,
  onClearFilters,
  onEditLink,
  onJumpToDuplicate,
  onCopyUrl,
  onOpenAndArchive,
  onOpenMobileSheet,
  onDragOverLink,
  onDropOnLink,
}: LaneColumnProps) {
  const t = useLanguageStore((s) => s.t);
  const { setNodeRef } = useDroppable({
    id: `folder-col:${group.id}`,
    data: { type: 'folder', folderId: group.id, folder: group },
  });
  const isDndOverThisLane = useWorkspaceDndIsOverFolder(group.id);
  const hasDndOverLinkInLane = useWorkspaceDndHasOverLinkInFolder(group.id);
  const effectiveIsDropTarget = isDropTarget || isDndOverThisLane;

  const isVirtualUngrouped = group.id === '__ungrouped__';
  const isCollapsed = Boolean(group.collapsed) && !isVirtualUngrouped;
  const [collapsePhase, setCollapsePhase] = useState<CollapsePhase>(() =>
    isCollapsed ? 'collapsed' : 'expanded'
  );
  const [isSpineEntering, setIsSpineEntering] = useState(false);

  const phaseRef = useRef<CollapsePhase>(collapsePhase);
  const prevCollapsedRef = useRef(isCollapsed);
  const lastWaveNonceRef = useRef(collapseWaveNonce);
  const waveTimerRef = useRef<number | null>(null);
  const phaseTimerRef = useRef<number | null>(null);
  const spineEnterTimerRef = useRef<number | null>(null);

  const clearCollapseTimers = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (waveTimerRef.current !== null) {
      window.clearTimeout(waveTimerRef.current);
      waveTimerRef.current = null;
    }
    if (phaseTimerRef.current !== null) {
      window.clearTimeout(phaseTimerRef.current);
      phaseTimerRef.current = null;
    }
    if (spineEnterTimerRef.current !== null) {
      window.clearTimeout(spineEnterTimerRef.current);
      spineEnterTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearCollapseTimers, [clearCollapseTimers]);

  useLayoutEffect(() => {
    if (prevCollapsedRef.current === isCollapsed) {
      lastWaveNonceRef.current = collapseWaveNonce;
      return;
    }

    prevCollapsedRef.current = isCollapsed;
    const isNewWave = collapseWaveNonce !== lastWaveNonceRef.current;
    lastWaveNonceRef.current = collapseWaveNonce;
    const waveDelay =
      isNewWave && collapseWaveDelayMs > 0 ? collapseWaveDelayMs : 0;

    clearCollapseTimers();

    const setPhase = (next: CollapsePhase) => {
      phaseRef.current = next;
      setCollapsePhase(next);
    };

    if (prefersReducedMotion()) {
      setIsSpineEntering(false);
      setPhase(isCollapsed ? 'collapsed' : 'expanded');
      return;
    }

    if (isCollapsed) {
      if (phaseRef.current === 'collapsed') {
        setIsSpineEntering(false);
        return;
      }

      const beginCollapse = () => {
        setIsSpineEntering(false);
        setPhase('collapsing');
        phaseTimerRef.current = window.setTimeout(() => {
          phaseTimerRef.current = null;
          setPhase('collapsed');
          setIsSpineEntering(true);
          spineEnterTimerRef.current = window.setTimeout(() => {
            spineEnterTimerRef.current = null;
            setIsSpineEntering(false);
          }, LANE_SPINE_ENTER_MS);
        }, LANE_COLLAPSE_MS);
      };

      if (waveDelay > 0 && phaseRef.current === 'expanded') {
        waveTimerRef.current = window.setTimeout(() => {
          waveTimerRef.current = null;
          beginCollapse();
        }, waveDelay);
      } else {
        beginCollapse();
      }
    } else {
      setIsSpineEntering(false);
      if (phaseRef.current === 'expanded') {
        return;
      }

      const beginExpand = () => {
        setPhase('expanding');
        phaseTimerRef.current = window.setTimeout(() => {
          phaseTimerRef.current = null;
          setPhase('expanded');
        }, LANE_EXPAND_MS);
      };

      if (waveDelay > 0 && phaseRef.current === 'collapsed') {
        waveTimerRef.current = window.setTimeout(() => {
          waveTimerRef.current = null;
          beginExpand();
        }, waveDelay);
      } else {
        beginExpand();
      }
    }
  }, [
    isCollapsed,
    collapseWaveNonce,
    collapseWaveDelayMs,
    clearCollapseTimers,
  ]);

  const isShowingCollapsedView = collapsePhase === 'collapsed';
  const showColorPicker = isColorPickerOpen && !isVirtualUngrouped && !isCollapsed;
  const showActionsMenu = isActionsMenuOpen && !isCollapsed;
  const colorPopoverPresence = useAnimatedPresence(showColorPicker, 140);
  const actionsPopoverPresence = useAnimatedPresence(showActionsMenu, 140);

  // Local rename draft keeps typing strictly inside this lane (zero board/sibling re-renders).
  const [draftName, setDraftName] = useState(group.name);
  const cancelledEditRef = useRef(false);
  const wasEditingRef = useRef(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const titleButtonRef = useRef<HTMLButtonElement | null>(null);
  const [reparentMeasureNonce, setReparentMeasureNonce] = useState(0);

  const colorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const colorPopoverRef = useRef<HTMLDivElement | null>(null);
  const actionsPopoverRef = useRef<HTMLDivElement | null>(null);
  const [colorPopoverPos, setColorPopoverPos] = useState<PopoverPosition | null>(
    null
  );
  const [actionsPopoverPos, setActionsPopoverPos] =
    useState<PopoverPosition | null>(null);

  // Progressive windowing bounds initial mounted TabCard + useSortable instances on huge lanes.
  const LANE_WINDOW_INITIAL = 40;
  const LANE_WINDOW_STEP = 40;
  const [visibleEntryLimit, setVisibleEntryLimit] = useState(LANE_WINDOW_INITIAL);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  const requiredEntryIndex = useMemo(() => {
    if (!laneHighlightedLinkId && !activeGroupDropLinkId) return -1;
    return clusteredItems.findIndex((entry) => {
      if (entry.type === 'subgroup') {
        return entry.subGroup.links.some(
          (l) =>
            l.id === laneHighlightedLinkId || l.id === activeGroupDropLinkId
        );
      }
      return (
        entry.link.id === laneHighlightedLinkId ||
        entry.link.id === activeGroupDropLinkId
      );
    });
  }, [clusteredItems, laneHighlightedLinkId, activeGroupDropLinkId]);

  const effectiveVisibleLimit =
    requiredEntryIndex >= visibleEntryLimit
      ? requiredEntryIndex + 10
      : visibleEntryLimit;

  const hasMoreClusteredItems = clusteredItems.length > effectiveVisibleLimit;

  const visibleClusteredItems = useMemo(
    () =>
      hasMoreClusteredItems
        ? clusteredItems.slice(0, effectiveVisibleLimit)
        : clusteredItems,
    [clusteredItems, effectiveVisibleLimit, hasMoreClusteredItems]
  );

  const visibleSortableIds = useMemo(() => {
    if (!hasMoreClusteredItems) return groupItemIds;
    const ids: string[] = [];
    for (const entry of visibleClusteredItems) {
      if (entry.type === 'subgroup') {
        for (const l of entry.subGroup.links) ids.push(l.id);
      } else {
        ids.push(entry.link.id);
      }
    }
    return ids;
  }, [groupItemIds, hasMoreClusteredItems, visibleClusteredItems]);

  const hiddenTabCount = useMemo(() => {
    if (!hasMoreClusteredItems) return 0;
    let count = 0;
    for (let i = effectiveVisibleLimit; i < clusteredItems.length; i++) {
      const entry = clusteredItems[i];
      count += entry.type === 'subgroup' ? entry.subGroup.links.length : 1;
    }
    return count;
  }, [clusteredItems, effectiveVisibleLimit, hasMoreClusteredItems]);

  useEffect(() => {
    if (requiredEntryIndex >= visibleEntryLimit) {
      setVisibleEntryLimit(requiredEntryIndex + 10);
    }
  }, [requiredEntryIndex, visibleEntryLimit]);

  useEffect(() => {
    if (isLoading || !hasMoreClusteredItems || isShowingCollapsedView) return;
    const sentinel = loadMoreSentinelRef.current;
    const root = scrollContainerRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleEntryLimit((prev) =>
            Math.min(clusteredItems.length, prev + LANE_WINDOW_STEP)
          );
        }
      },
      { root, rootMargin: '240px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    clusteredItems.length,
    hasMoreClusteredItems,
    isShowingCollapsedView,
    isLoading,
  ]);

  useEffect(() => {
    if (isEditingName && !wasEditingRef.current) {
      setDraftName(group.name);
      cancelledEditRef.current = false;
      requestAnimationFrame(() => {
        if (titleInputRef.current?.isConnected) {
          titleInputRef.current.focus();
          titleInputRef.current.select();
        }
      });
    }
    wasEditingRef.current = isEditingName;
  }, [isEditingName, group.name]);

  // Measure and clamp portaled ColorPicker position against viewport edges.
  useLayoutEffect(() => {
    if (!showColorPicker || !colorTriggerRef.current) {
      return;
    }
    const isDesktop = window.innerWidth >= 768;
    const initial = computePopoverPosition(
      colorTriggerRef.current,
      isDesktop ? 256 : 312,
      isDesktop ? 196 : 248
    );
    setColorPopoverPos(initial);

    const frame = requestAnimationFrame(() => {
      if (colorTriggerRef.current && colorPopoverRef.current) {
        const popRect = colorPopoverRef.current.getBoundingClientRect();
        if (popRect.width > 0 && popRect.height > 0) {
          setColorPopoverPos(
            computePopoverPosition(
              colorTriggerRef.current,
              popRect.width,
              popRect.height
            )
          );
        }
      }
      const activeSwatch =
        colorPopoverRef.current?.querySelector<HTMLButtonElement>(
          'button[aria-pressed="true"]'
        ) ??
        colorPopoverRef.current?.querySelector<HTMLButtonElement>('button');
      activeSwatch?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [showColorPicker]);

  // Measure and clamp portaled ActionsMenu position against viewport edges.
  useLayoutEffect(() => {
    if (!showActionsMenu || !actionsTriggerRef.current) {
      return;
    }
    if (reparentMeasureNonce === 0) {
      const initial = computePopoverPosition(actionsTriggerRef.current, 224, 300);
      setActionsPopoverPos(initial);
    }

    const frame = requestAnimationFrame(() => {
      if (actionsTriggerRef.current && actionsPopoverRef.current) {
        const popRect = actionsPopoverRef.current.getBoundingClientRect();
        if (popRect.width > 0 && popRect.height > 0) {
          setActionsPopoverPos(
            computePopoverPosition(
              actionsTriggerRef.current,
              popRect.width,
              popRect.height
            )
          );
        }
      }
      if (reparentMeasureNonce === 0) {
        const firstItem =
          actionsPopoverRef.current?.querySelector<HTMLButtonElement>(
            '[role="menuitem"]:not([disabled])'
          );
        firstItem?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [showActionsMenu, reparentMeasureNonce]);

  useEffect(() => {
    if (!showActionsMenu) {
      setReparentMeasureNonce(0);
    }
  }, [showActionsMenu]);

  // Close open lane popover on outside click, Escape (when no modal dialog is open), Ctrl+K, scroll, resize, or modal open.
  useEffect(() => {
    if (!showColorPicker && !showActionsMenu) return;

    const activeTrigger = showColorPicker
      ? colorTriggerRef.current
      : actionsTriggerRef.current;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        colorPopoverRef.current?.contains(target) ||
        actionsPopoverRef.current?.contains(target) ||
        colorTriggerRef.current?.contains(target) ||
        actionsTriggerRef.current?.contains(target)
      ) {
        return;
      }
      onClosePopovers();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        onClosePopovers();
        return;
      }
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        e.stopPropagation();
        onClosePopovers();
        requestAnimationFrame(() => {
          if (activeTrigger?.isConnected) {
            activeTrigger.focus();
          }
        });
      } else if (e.key === 'Tab' && showActionsMenu) {
        onClosePopovers();
      }
    };

    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (
        target &&
        (colorPopoverRef.current?.contains(target) ||
          actionsPopoverRef.current?.contains(target))
      ) {
        return;
      }
      onClosePopovers();
    };

    const handleResize = () => {
      onClosePopovers();
    };

    const handleExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        onClosePopovers();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
    };
  }, [showColorPicker, showActionsMenu, onClosePopovers]);

  const handleAddViaModal = useCallback(
    (folderId: string) => {
      onOpenAddModal(
        LinkStatus.UNREAD,
        folderId === '__ungrouped__' ? undefined : folderId
      );
    },
    [onOpenAddModal]
  );

  const handleReparentListToggle = useCallback(() => {
    setReparentMeasureNonce((prev) => prev + 1);
  }, []);

  const colorKey: TabGroupColor = group.color ?? 'blue';
  const isGroupReorderTarget = reorderPosition !== null;
  const laneAriaName = parentPath ? `${parentPath} / ${group.name}` : group.name;
  const colorPopoverId = `lane-color-picker-${group.id}`;

  if (isShowingCollapsedView) {
    return (
      <section
        ref={setNodeRef}
        id={`tab-group-col-${group.id}`}
        tabIndex={-1}
        draggable
        onDragStart={(e) => onHeaderDragStart(e, group)}
        onDragEnd={onHeaderDragEnd}
        style={getTabGroupCssVars(style)}
        data-testid={`lane-collapsed-${group.id}`}
        data-collapsed="true"
        data-entering={isSpineEntering ? 'true' : undefined}
        data-drop-target={effectiveIsDropTarget ? 'true' : undefined}
        data-reorder-target={isGroupReorderTarget ? 'true' : undefined}
        data-focused={
          isFocused &&
          !isDraggingThisGroup &&
          !isGroupReorderTarget &&
          !effectiveIsDropTarget
            ? 'true'
            : undefined
        }
        aria-label={t.board.tabGroupAria(laneAriaName)}
        onClick={() => onFocusGroup(group.id)}
        onDragOver={(e) => onDragOverLane(e, group.id)}
        onDragLeave={(e) => onDragLeaveLane(e, group.id)}
        onDrop={(e) => onDropOnLane(e, group.id)}
        className={`tf-lane-collapsed min-h-[188px] max-h-full focus-visible:outline-2 focus-visible:outline-[var(--tf-accent)] focus-visible:outline-offset-2 ${
          isDraggingThisGroup
            ? 'opacity-50 scale-[0.98] border-dashed border-[var(--tf-accent)]'
            : isGroupReorderTarget
            ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]'
            : effectiveIsDropTarget
            ? 'border-dashed border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]/40'
            : ''
        }`}
      >
        {reorderPosition === 'before' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-1.5 rounded-l-[var(--tf-radius-lg)] bg-[var(--tf-accent)] z-30"
          />
        )}
        {reorderPosition === 'after' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-1.5 rounded-r-[var(--tf-radius-lg)] bg-[var(--tf-accent)] z-30"
          />
        )}

        <div
          aria-hidden="true"
          className={`h-1 w-full shrink-0 ${style.topBar}`}
        />

        <button
          type="button"
          data-testid={`expand-lane-btn-${group.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleCollapse?.(group.id);
          }}
          aria-label={t.lane.expandLaneAria(laneAriaName)}
          title={`${laneAriaName}: ${t.lane.expandLane}`}
          className="w-full min-h-[44px] flex-1 flex flex-col items-center gap-2.5 py-2.5 px-1 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--tf-accent)] tf-press"
        >
          <ChevronsRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="tf-lane-collapsed-count shrink-0">
            {groupLinks.length}
          </span>
          <span className="tf-lane-collapsed-title flex-1 min-h-0">
            {group.name}
          </span>
        </button>
      </section>
    );
  }

  return (
    <section
      ref={setNodeRef}
      id={`tab-group-col-${group.id}`}
      tabIndex={-1}
      style={getTabGroupCssVars(style)}
      data-collapse-phase={
        collapsePhase === 'collapsing' || collapsePhase === 'expanding'
          ? collapsePhase
          : undefined
      }
      data-focused={
        isFocused &&
        !isDraggingThisGroup &&
        !isGroupReorderTarget &&
        !effectiveIsDropTarget
          ? 'true'
          : undefined
      }
      aria-label={t.board.tabGroupAria(laneAriaName)}
      onClick={() => onFocusGroup(group.id)}
      onDragOver={(e) => onDragOverLane(e, group.id)}
      onDragLeave={(e) => onDragLeaveLane(e, group.id)}
      onDrop={(e) => onDropOnLane(e, group.id)}
      className={`tf-lane relative overflow-hidden w-[min(calc(100vw-3.5rem),304px)] sm:w-[276px] md:w-[288px] lg:w-[300px] shrink-0 flex flex-col max-h-full rounded-[var(--tf-radius-lg)] border transition-[opacity,scale,background-color,border-color] duration-[180ms] ease-out focus-visible:outline-2 focus-visible:outline-[var(--tf-accent)] focus-visible:outline-offset-2 ${
        isDraggingThisGroup
          ? 'opacity-50 scale-[0.98] border-dashed border-[var(--tf-accent)]'
          : isGroupReorderTarget
          ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]'
          : effectiveIsDropTarget
          ? 'border-dashed border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]/40'
          : ''
      }`}
    >
      {reorderPosition === 'before' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-1.5 rounded-l-[var(--tf-radius-lg)] bg-[var(--tf-accent)] z-30"
        />
      )}
      {reorderPosition === 'after' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-1.5 rounded-r-[var(--tf-radius-lg)] bg-[var(--tf-accent)] z-30"
        />
      )}

      <div className="shrink-0 rounded-t-[calc(var(--tf-radius-lg)-1px)] overflow-hidden">
        <div
          aria-hidden="true"
          className={`h-1 w-full shrink-0 ${style.topBar}`}
        />

        <header
          draggable={!isEditingName && !isVirtualUngrouped}
          onDragStart={(e) => onHeaderDragStart(e, group)}
          onDragEnd={onHeaderDragEnd}
          title={
            !isEditingName && !isVirtualUngrouped
              ? t.board.dragGroupTitle
              : undefined
          }
          className={`tf-lane-header px-2.5 sm:px-3 py-2 border-b flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 select-none transition-colors duration-150 ease-out ${
            !isEditingName && !isVirtualUngrouped
              ? 'cursor-grab active:cursor-grabbing'
              : ''
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {isVirtualUngrouped ? (
              <h2 className="tf-lane-title tf-text-body font-semibold truncate min-w-0 flex-1 px-0.5 py-0.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] flex items-center">
                {group.name}
              </h2>
            ) : (
              <>
                <h2 className="sr-only">{laneAriaName}</h2>
                <div className="inline-flex items-center gap-1 min-w-0 flex-1">
                  {parentPath && !isEditingName && (
                    <span
                      data-testid={`lane-parent-breadcrumb-${group.id}`}
                      title={`${parentPath} / ${group.name}`}
                      className="tf-lane-breadcrumb tf-text-sm font-medium leading-none truncate max-w-[38%] shrink"
                    >
                      {parentPath} /
                    </span>
                  )}
                  {isEditingName ? (
                    <input
                      ref={titleInputRef}
                      id={`tab-group-title-input-${group.id}`}
                      type="text"
                      autoFocus
                      maxLength={MAX_FOLDER_NAME_BYTES}
                      value={draftName}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if ((e.nativeEvent as InputEvent).isComposing) {
                          setDraftName(raw);
                        } else {
                          setDraftName(truncateUtf8(raw, MAX_FOLDER_NAME_BYTES));
                        }
                      }}
                      onCompositionEnd={(e) => {
                        setDraftName(
                          truncateUtf8(
                            e.currentTarget.value,
                            MAX_FOLDER_NAME_BYTES
                          )
                        );
                      }}
                      onBlur={() => {
                        if (cancelledEditRef.current) {
                          cancelledEditRef.current = false;
                          return;
                        }
                        const sanitized = sanitizeFolderNameInput(
                          draftName,
                          MAX_FOLDER_NAME_BYTES
                        );
                        onCommitGroupName(group.id, sanitized);
                      }}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) {
                          return;
                        }
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                          requestAnimationFrame(() => {
                            if (titleButtonRef.current?.isConnected) {
                              titleButtonRef.current.focus();
                            }
                          });
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          cancelledEditRef.current = true;
                          setDraftName(group.name);
                          onCancelEditingGroup(group.id);
                          requestAnimationFrame(() => {
                            if (titleButtonRef.current?.isConnected) {
                              titleButtonRef.current.focus();
                            }
                          });
                        }
                      }}
                      aria-label={t.sidebar.editGroupNameAria(group.name)}
                      className={`tf-lane-title w-full min-w-0 flex-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] bg-[var(--tf-card)] text-[var(--tf-text)] tf-text-body font-semibold truncate rounded-[var(--tf-radius-sm)] px-1.5 py-0.5 -mx-1 border border-[var(--tf-border-control)] focus:border-[var(--tf-accent)] transition-colors duration-150 ease-out cursor-text`}
                    />
                  ) : (
                    <button
                      ref={titleButtonRef}
                      type="button"
                      data-testid={`lane-title-btn-${group.id}`}
                      onClick={() => onFocusGroup(group.id)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onStartEditingGroup(group.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'F2') {
                          e.preventDefault();
                          e.stopPropagation();
                          onStartEditingGroup(group.id);
                        }
                      }}
                      title={t.board.editGroupTitle}
                      className={`tf-lane-title w-full min-w-0 flex-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] text-left bg-transparent tf-text-body font-semibold truncate rounded-[var(--tf-radius-sm)] px-1.5 py-0.5 ${
                        parentPath ? '-mr-1' : '-mx-1'
                      } border border-transparent hover:border-[var(--tf-border)] transition-colors duration-150 ease-out [cursor:inherit]`}
                    >
                      {group.name}
                    </button>
                  )}
                </div>
              </>
            )}

            {group.pinned && !isVirtualUngrouped && (
              <Pin
                className="w-3 h-3 text-[var(--tf-accent)] shrink-0"
                aria-label={t.board.pinnedBadge}
              />
            )}
            <span className="tf-lane-count tf-text-sm tf-tabular font-semibold leading-none px-1 py-0.5 shrink-0">
              {groupLinks.length}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0 relative">
            {!isVirtualUngrouped && (
              <button
                ref={colorTriggerRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleColorPicker(group.id);
                }}
                aria-expanded={showColorPicker}
                aria-controls={showColorPicker ? colorPopoverId : undefined}
                aria-label={t.board.changeColorAria(group.name)}
                title={t.board.changeColorTitle}
                className="tf-lane-action min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] inline-flex items-center justify-center transition-colors duration-150 ease-out tf-press"
              >
                <span
                  aria-hidden="true"
                  className="tf-lane-swatch w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 rounded-full"
                />
              </button>
            )}

            {colorPopoverPresence.shouldRender &&
              colorPopoverPos &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={colorPopoverRef}
                  id={colorPopoverId}
                  aria-hidden={colorPopoverPresence.isClosing || undefined}
                  inert={colorPopoverPresence.isClosing}
                  data-state={colorPopoverPresence.dataState}
                  onAnimationEnd={colorPopoverPresence.handleAnimationEnd}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: 'fixed',
                    left: `${colorPopoverPos.left}px`,
                    ...(colorPopoverPos.placeAbove
                      ? { bottom: `${colorPopoverPos.bottom}px` }
                      : { top: `${colorPopoverPos.top}px` }),
                    maxHeight: `${colorPopoverPos.maxHeight}px`,
                  }}
                  className={`z-40 overflow-y-auto p-3 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop w-max max-w-[calc(100vw-1rem)] ${
                    colorPopoverPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
                  } ${
                    colorPopoverPos.placeAbove
                      ? 'origin-bottom-right'
                      : 'origin-top-right'
                  }`}
                >
                  <ColorSwatchPicker
                    selectedColor={colorKey}
                    onSelect={(cKey) => {
                      onSelectColor(group.id, cKey);
                      requestAnimationFrame(() => {
                        if (colorTriggerRef.current?.isConnected) {
                          colorTriggerRef.current.focus();
                        }
                      });
                    }}
                    getColorLabel={(cKey) => t.board.colors[cKey]}
                    groupAriaLabel={t.chromeImport.colorLabel}
                    headerLabel={t.board.changeColorTitle}
                    surfaceBgVar="var(--tf-elevated)"
                  />
                </div>,
                document.body
              )}

            {!isVirtualUngrouped && onToggleCollapse && (
              <button
                type="button"
                data-testid={`collapse-lane-btn-${group.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onClosePopovers();
                  onToggleCollapse(group.id);
                }}
                title={t.lane.collapseLane}
                aria-label={t.lane.collapseLaneAria(group.name)}
                className="tf-lane-action hidden md:inline-flex min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 items-center justify-center rounded-[var(--tf-radius-sm)] transition-colors duration-150 ease-out tf-press"
              >
                <ChevronsLeft
                  className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4"
                  aria-hidden="true"
                />
              </button>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClosePopovers();
                onOpenAddModal(
                  LinkStatus.UNREAD,
                  isVirtualUngrouped ? undefined : group.id
                );
              }}
              title={t.board.addLinkToGroupTitle(group.name)}
              aria-label={t.board.addLinkToGroupAria(group.name)}
              className="tf-lane-action hidden md:inline-flex min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 items-center justify-center rounded-[var(--tf-radius-sm)] transition-colors duration-150 ease-out tf-press"
            >
              <Plus
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4"
                aria-hidden="true"
              />
            </button>

            <button
              ref={actionsTriggerRef}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleActionsMenu(group.id);
              }}
              aria-expanded={showActionsMenu}
              aria-haspopup="menu"
              aria-label={t.board.groupActionsAria(group.name)}
              className="tf-lane-action min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] transition-colors duration-150 ease-out tf-press"
            >
              <MoreVertical
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4"
                aria-hidden="true"
              />
            </button>

            {actionsPopoverPresence.shouldRender &&
              actionsPopoverPos &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={actionsPopoverRef}
                  role="menu"
                  aria-label={t.board.groupActionsAria(group.name)}
                  aria-hidden={actionsPopoverPresence.isClosing || undefined}
                  inert={actionsPopoverPresence.isClosing}
                  data-state={actionsPopoverPresence.dataState}
                  onAnimationEnd={actionsPopoverPresence.handleAnimationEnd}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={handleMenuListKeyDown}
                  style={{
                    position: 'fixed',
                    left: `${actionsPopoverPos.left}px`,
                    ...(actionsPopoverPos.placeAbove
                      ? { bottom: `${actionsPopoverPos.bottom}px` }
                      : { top: `${actionsPopoverPos.top}px` }),
                    maxHeight: `${actionsPopoverPos.maxHeight}px`,
                  }}
                  className={`z-40 overflow-y-auto min-w-[200px] max-w-[calc(100vw-1rem)] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop flex flex-col gap-0.5 ${
                    actionsPopoverPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
                  } ${
                    actionsPopoverPos.placeAbove
                      ? 'origin-bottom-right'
                      : 'origin-top-right'
                  }`}
                >
                  <LaneActionsMenuBody
                    group={group}
                    isVirtualUngrouped={isVirtualUngrouped}
                    groupLinks={groupLinks}
                    selectedLinkIds={selectedLinkIds}
                    isSelectionMode={isSelectionMode}
                    groupStyles={groupStyles}
                    actionsTriggerRef={actionsTriggerRef}
                    onClosePopovers={onClosePopovers}
                    onStartEditingGroup={onStartEditingGroup}
                    onToggleCollapse={onToggleCollapse}
                    onTogglePinGroup={onTogglePinGroup}
                    onOpenAddModal={onOpenAddModal}
                    onOpenImportModal={onOpenImportModal}
                    onOpenAllInGroup={onOpenAllInGroup}
                    onToggleSelectGroup={onToggleSelectGroup}
                    onSortGroup={onSortGroup}
                    onMoveFolderStep={onMoveFolderStep}
                    onReparentFolder={onReparentFolder}
                    onShareGroup={onShareGroup}
                    onExportGroupMarkdown={onExportGroupMarkdown}
                    onReparentListToggle={handleReparentListToggle}
                  />
                </div>,
                document.body
              )}
          </div>
        </header>
      </div>

      <div
        ref={scrollContainerRef}
        data-tab-list-scroll="true"
        inert={collapsePhase === 'collapsing'}
        onDragOver={(e) => onDragOverTabList(e, group.id)}
        onDrop={(e) => onDropOnLane(e, group.id)}
        className={`tf-lane-body p-2 rounded-b-[calc(var(--tf-radius-lg)-1px)] ${
          cardDensity === 'compact'
            ? 'space-y-1 md:space-y-0.5 touch:space-y-1'
            : 'space-y-1'
        } flex-1 min-h-0 overflow-y-auto overscroll-contain transition-colors duration-150 ease-out ${
          effectiveIsDropTarget ? 'bg-[var(--tf-accent-soft)]' : ''
        }`}
      >
        {isLoading ? (
          <div
            role="status"
            aria-live="polite"
            className={
              cardDensity === 'compact'
                ? 'space-y-1 md:space-y-0.5 touch:space-y-1 py-0.5'
                : 'space-y-1 py-0.5'
            }
          >
            <p className="px-1 tf-text-sm text-[var(--tf-text-muted)]">
              {t.auth.loading}
            </p>
            <div
              aria-hidden="true"
              className={`${
                cardDensity === 'compact' ? 'h-9' : 'h-12'
              } rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] animate-pulse`}
            />
            <div
              aria-hidden="true"
              className={`${
                cardDensity === 'compact' ? 'h-9' : 'h-12'
              } rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] animate-pulse`}
            />
          </div>
        ) : groupLinks.length === 0 ? (
          isFiltered ? (
            <div
              data-testid={`filtered-empty-lane-${group.id}`}
              className="px-2.5 py-4 text-center space-y-2"
            >
              <p className="tf-text-sm text-[var(--tf-text-muted)]">
                {t.filters.noMatchingTabsInGroup}
              </p>
              {onClearFilters && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearFilters();
                  }}
                  className="tf-btn-danger-soft inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] border tf-text-sm transition-colors duration-150 tf-press"
                >
                  <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t.filters.clearFilters}</span>
                </button>
              )}
            </div>
          ) : (
            <EmptyLaneState
              group={group}
              isDragOver={effectiveIsDropTarget}
              onAddViaModal={handleAddViaModal}
              onQuickSaveUrl={onQuickSaveUrl}
              onOpenImportModal={onOpenImportModal}
            />
          )
        ) : (
          <SortableContext
            items={visibleSortableIds}
            strategy={NOOP_SORTING_STRATEGY}
          >
            {visibleClusteredItems.map((entry) => {
              if (entry.type === 'subgroup') {
                const subHighlightedLinkId =
                  laneHighlightedLinkId !== null &&
                  entry.subGroup.links.some((l) => l.id === laneHighlightedLinkId)
                    ? laneHighlightedLinkId
                    : null;
                const subHasDrop =
                  activeGroupDropLinkId !== null &&
                  entry.subGroup.links.some((l) => l.id === activeGroupDropLinkId);
                const subDuplicateMap =
                  duplicateMap &&
                  entry.subGroup.links.some((l) => duplicateMap.has(l.id))
                    ? duplicateMap
                    : undefined;

                return (
                  <TabSubGroup
                    key={entry.subGroup.key}
                    subGroup={entry.subGroup}
                    groupId={group.id}
                    density={cardDensity}
                    highlightedLinkId={subHighlightedLinkId}
                    selectedLinkIds={selectedLinkIds}
                    isSelectionMode={isSelectionMode}
                    activeTagFilter={activeTagFilter}
                    duplicateMap={subDuplicateMap}
                    activeDropLinkId={subHasDrop ? activeGroupDropLinkId : null}
                    activeDropPosition={subHasDrop ? activeGroupDropPosition : null}
                    onUpdateLinkMeta={onUpdateLinkMeta}
                    onDelete={onDeleteLink}
                    onToggleSelectLink={onToggleSelectLink}
                    onToggleSelectSubGroup={onToggleSelectGroup}
                    onOpenAllSubGroup={onOpenAllInGroup}
                    onFilterByTag={onFilterByTag}
                    onEditLink={onEditLink}
                    onJumpToDuplicate={onJumpToDuplicate}
                    onCopyUrl={onCopyUrl}
                    onOpenAndArchive={onOpenAndArchive}
                    onOpenMobileSheet={onOpenMobileSheet}
                    onDragOverLink={onDragOverLink}
                    onDropOnLink={onDropOnLink}
                  />
                );
              }

              return (
                <TabCard
                  key={entry.link.id}
                  link={entry.link}
                  groupId={group.id}
                  density={cardDensity}
                  isHighlighted={laneHighlightedLinkId === entry.link.id}
                  isSelected={selectedLinkIds.has(entry.link.id)}
                  isSelectionMode={isSelectionMode}
                  activeTagFilter={activeTagFilter}
                  duplicateInfo={duplicateMap?.get(entry.link.id) ?? null}
                  dropPosition={
                    activeGroupDropLinkId === entry.link.id
                      ? activeGroupDropPosition
                      : null
                  }
                  onUpdateLinkMeta={onUpdateLinkMeta}
                  onDelete={onDeleteLink}
                  onToggleSelect={onToggleSelectLink}
                  onFilterByTag={onFilterByTag}
                  onEditLink={onEditLink}
                  onJumpToDuplicate={onJumpToDuplicate}
                  onCopyUrl={onCopyUrl}
                  onOpenAndArchive={onOpenAndArchive}
                  onOpenMobileSheet={onOpenMobileSheet}
                  onDragOverLink={onDragOverLink}
                  onDropOnLink={onDropOnLink}
                />
              );
            })}

            {hasMoreClusteredItems && (
              <div ref={loadMoreSentinelRef} className="pt-1 pb-1.5 text-center">
                <button
                  type="button"
                  data-testid={`lane-show-more-${group.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setVisibleEntryLimit((prev) =>
                      Math.min(clusteredItems.length, prev + LANE_WINDOW_STEP)
                    );
                  }}
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] transition-colors duration-150 tf-press"
                >
                  {t.lane.showMoreTabs(hiddenTabCount)}
                </button>
              </div>
            )}

            {effectiveIsDropTarget &&
              !activeGroupDropLinkId &&
              !hasDndOverLinkInLane && (
                <div className="rounded-[var(--tf-radius-md)] border border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] px-3 py-2.5 text-center tf-text-sm font-medium text-[var(--tf-accent-text)]">
                  {t.board.dropToAdd(group.name)}
                </div>
              )}
          </SortableContext>
        )}
      </div>
    </section>
  );
});
