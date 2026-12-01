'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, MoreVertical, Plus } from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { useLanguageStore } from '@/store/useLanguageStore';
import { clusterGroupLinksBySource } from '@/lib/kanban-rules';
import {
  Folder,
  LinkItem,
  LinkStatus,
  TAB_GROUP_COLORS,
  TabGroupColor,
} from '@/lib/types';
import { EmptyLaneState } from '@/components/EmptyLaneState';
import { TabGroupStyleEntry } from '@/components/kanban/tab-group-styles';
import { TabCard, TabCardMetaPatch } from '@/components/kanban/TabCard';
import { TabSubGroup } from '@/components/kanban/TabSubGroup';

const NOOP_SORTING_STRATEGY = () => null;

export interface LaneClusterEntry {
  groupLinks: LinkItem[];
  itemIds: string[];
  itemIdSet: Set<string>;
  items: ReturnType<typeof clusterGroupLinksBySource>['items'];
}

export interface LaneColumnProps {
  group: Folder;
  style: TabGroupStyleEntry;
  groupStyles: Record<TabGroupColor, TabGroupStyleEntry>;
  groupLinks: LinkItem[];
  groupItemIds: string[];
  clusteredItems: ReturnType<typeof clusterGroupLinksBySource>['items'];
  cardDensity: 'rich' | 'compact';
  isLoading: boolean;
  isFocused: boolean;
  isDropTarget: boolean;
  isDraggingThisGroup: boolean;
  reorderPosition: 'before' | 'after' | null;
  isEditingName: boolean;
  isColorPickerOpen: boolean;
  isActionsMenuOpen: boolean;
  laneDraggedLinkId: string | null;
  laneHighlightedLinkId: string | null;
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
  onToggleColorPicker: (groupId: string) => void;
  onSelectColor: (groupId: string, color: TabGroupColor) => void;
  onToggleActionsMenu: (groupId: string) => void;
  onClosePopovers: () => void;
  onOpenAddModal: (defaultStatus?: LinkStatus, defaultFolderId?: string) => void;
  onOpenAllInGroup: (groupLinks: LinkItem[]) => void;
  onQuickSaveUrl: (url: string, folderId: string) => Promise<boolean>;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDeleteLink: (linkId: string) => void;
  onLinkDragEnd: () => void;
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
  style,
  groupStyles,
  groupLinks,
  groupItemIds,
  clusteredItems,
  cardDensity,
  isLoading,
  isFocused,
  isDropTarget,
  isDraggingThisGroup,
  reorderPosition,
  isEditingName,
  isColorPickerOpen,
  isActionsMenuOpen,
  laneDraggedLinkId,
  laneHighlightedLinkId,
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
  onToggleColorPicker,
  onSelectColor,
  onToggleActionsMenu,
  onClosePopovers,
  onOpenAddModal,
  onOpenAllInGroup,
  onQuickSaveUrl,
  onUpdateLinkMeta,
  onDeleteLink,
  onLinkDragEnd,
  onDragOverLink,
  onDropOnLink,
}: LaneColumnProps) {
  const { t } = useLanguageStore();
  const { setNodeRef } = useDroppable({
    id: `folder-col:${group.id}`,
    data: { type: 'folder', folderId: group.id, folder: group },
  });

  // Local rename draft keeps typing strictly inside this lane (zero board/sibling re-renders).
  const [draftName, setDraftName] = useState(group.name);
  const cancelledEditRef = useRef(false);
  const wasEditingRef = useRef(false);

  useEffect(() => {
    if (isEditingName && !wasEditingRef.current) {
      setDraftName(group.name);
      cancelledEditRef.current = false;
    }
    wasEditingRef.current = isEditingName;
  }, [isEditingName, group.name]);

  const handleAddViaModal = useCallback(
    (folderId: string) => {
      onOpenAddModal(LinkStatus.UNREAD, folderId);
    },
    [onOpenAddModal]
  );

  const colorKey: TabGroupColor = group.color ?? 'blue';
  const isGroupReorderTarget = reorderPosition !== null;

  return (
    <section
      ref={setNodeRef}
      id={`tab-group-col-${group.id}`}
      aria-label={t.board.tabGroupAria(group.name)}
      onClick={() => onFocusGroup(group.id)}
      onDragOver={(e) => onDragOverLane(e, group.id)}
      onDragLeave={(e) => onDragLeaveLane(e, group.id)}
      onDrop={(e) => onDropOnLane(e, group.id)}
      className={`relative w-[calc(100vw-3.5rem)] max-w-[288px] sm:w-[264px] md:w-[276px] lg:w-[288px] shrink-0 flex flex-col max-h-full rounded-lg border bg-[var(--tf-surface)] overflow-hidden transition-[opacity,scale,border-color,box-shadow] ${
        isDraggingThisGroup
          ? 'opacity-50 scale-[0.98] border-dashed border-[var(--tf-accent)]'
          : isGroupReorderTarget
          ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]'
          : isDropTarget
          ? 'border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]'
          : isFocused
          ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]/60 shadow-lg'
          : `border-[var(--tf-border)] ${style.borderHover}`
      }`}
    >
      {/* Visual insertion edge indicator when reordering Tab Groups */}
      {reorderPosition === 'before' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-1.5 bg-[var(--tf-accent)] z-30"
        />
      )}
      {reorderPosition === 'after' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-1.5 bg-[var(--tf-accent)] z-30"
        />
      )}

      {/* Google Chrome Tab Group Colored Top Accent Line */}
      <div className={`h-[3px] w-full shrink-0 ${style.topBar}`} />

      {/* Collapsible & Draggable Tab Group Header */}
      <header
        draggable={!isEditingName && group.id !== '__ungrouped__'}
        onDragStart={(e) => onHeaderDragStart(e, group)}
        onDragEnd={onHeaderDragEnd}
        title={
          !isEditingName && group.id !== '__ungrouped__'
            ? t.board.dragGroupTitle
            : undefined
        }
        className={`px-2.5 sm:px-3 py-2 sm:py-2.5 border-b border-[var(--tf-border)] flex items-center justify-between gap-1.5 sm:gap-2 bg-[var(--tf-elevated)] shrink-0 select-none ${
          !isEditingName && group.id !== '__ungrouped__'
            ? 'cursor-grab active:cursor-grabbing'
            : ''
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <h2 className="sr-only">{group.name}</h2>
          <div className="inline-flex items-center gap-1.5 min-w-0 max-w-[164px] sm:max-w-[176px]">
            <input
              id={`tab-group-title-input-${group.id}`}
              type="text"
              value={isEditingName ? draftName : group.name}
              onFocus={() => {
                if (!isEditingName) {
                  setDraftName(group.name);
                  cancelledEditRef.current = false;
                  onStartEditingGroup(group.id);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={() => {
                if (cancelledEditRef.current) {
                  cancelledEditRef.current = false;
                  return;
                }
                onCommitGroupName(group.id, draftName);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  cancelledEditRef.current = true;
                  setDraftName(group.name);
                  onCancelEditingGroup(group.id);
                  e.currentTarget.blur();
                }
              }}
              aria-label={t.sidebar.editGroupNameAria(group.name)}
              title={t.board.editGroupTitle}
              className="w-full min-w-0 bg-transparent text-[13px] font-semibold text-[var(--tf-text)] truncate rounded px-1 -mx-0.5 border border-transparent focus:border-[var(--tf-accent)] focus:bg-[var(--tf-canvas)] focus:text-[var(--tf-text)] focus:outline-none transition-colors cursor-text"
            />
          </div>

          <span className="font-mono text-[11px] tabular-nums text-[var(--tf-text-muted)] shrink-0">
            {groupLinks.length}
          </span>
        </div>

        {/* Group Actions: Change Color & Three-dots Menu (Open All + New Tab) */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 relative">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleColorPicker(group.id);
            }}
            aria-label={t.board.changeColorAria(group.name)}
            title={t.board.changeColorTitle}
            className="p-1.5 rounded hover:bg-[var(--tf-surface)] flex items-center justify-center tf-press"
          >
            <span className={`w-2.5 h-2.5 rounded-full ${style.dot}`} />
          </button>

          {isColorPickerOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-8 z-30 p-3 rounded-xl border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] shadow-2xl grid grid-cols-6 gap-2.5 w-max tf-pop-in origin-top-right"
            >
              {TAB_GROUP_COLORS.map((cKey) => (
                <button
                  key={cKey}
                  type="button"
                  title={t.board.colors[cKey]}
                  aria-label={t.board.setColorAria(t.board.colors[cKey])}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectColor(group.id, cKey);
                  }}
                  className={`w-5 h-5 rounded-full ${groupStyles[cKey].dot} border border-black/20 dark:border-white/25 shadow-xs hover:scale-125 transition-transform ${
                    colorKey === cKey
                      ? 'ring-2 ring-[var(--tf-text)] ring-offset-2 ring-offset-[var(--tf-elevated)] scale-110'
                      : 'opacity-95 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClosePopovers();
              onOpenAddModal(LinkStatus.UNREAD, group.id);
            }}
            title={t.board.addLinkToGroupTitle(group.name)}
            aria-label={t.board.addLinkToGroupAria(group.name)}
            className="p-1 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] rounded transition-colors tf-press"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleActionsMenu(group.id);
            }}
            aria-expanded={isActionsMenuOpen}
            aria-label={t.board.groupActionsAria(group.name)}
            className="p-1 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] transition-colors tf-press"
          >
            <MoreVertical className="w-3.5 h-3.5" />
          </button>

          {isActionsMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-8 z-30 min-w-[148px] p-1 rounded-md border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] shadow-xl flex flex-col gap-0.5 tf-pop-in origin-top-right"
            >
              <button
                type="button"
                onClick={() => {
                  onClosePopovers();
                  onOpenAddModal(LinkStatus.UNREAD, group.id);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[11px] font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] rounded transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{t.emptyLane.addLink}</span>
              </button>

              <button
                type="button"
                disabled={groupLinks.length === 0}
                onClick={() => {
                  onClosePopovers();
                  onOpenAllInGroup(groupLinks);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[11px] font-mono text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] disabled:opacity-40 disabled:pointer-events-none rounded transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>{t.board.openAll}</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Group Tabs List */}
      <div
        data-tab-list-scroll="true"
        onDragOver={(e) => onDragOverTabList(e, group.id)}
        onDrop={(e) => onDropOnLane(e, group.id)}
        className={`p-2 ${
          cardDensity === 'compact' ? 'space-y-1' : 'space-y-1.5'
        } flex-1 min-h-0 overflow-y-auto overscroll-contain transition-colors ${
          isDropTarget ? 'bg-[var(--tf-accent-soft)]' : ''
        }`}
      >
        {isLoading ? (
          <div className="h-14 rounded-md bg-[var(--tf-elevated)] animate-pulse" />
        ) : groupLinks.length === 0 ? (
          <EmptyLaneState
            group={group}
            isDragOver={isDropTarget}
            onAddViaModal={handleAddViaModal}
            onQuickSaveUrl={onQuickSaveUrl}
          />
        ) : (
          <SortableContext
            items={groupItemIds}
            strategy={NOOP_SORTING_STRATEGY}
          >
            {clusteredItems.map((entry) => {
              if (entry.type === 'subgroup') {
                const subDraggedLinkId =
                  laneDraggedLinkId !== null &&
                  entry.subGroup.links.some((l) => l.id === laneDraggedLinkId)
                    ? laneDraggedLinkId
                    : null;
                const subHighlightedLinkId =
                  laneHighlightedLinkId !== null &&
                  entry.subGroup.links.some((l) => l.id === laneHighlightedLinkId)
                    ? laneHighlightedLinkId
                    : null;
                const subHasDrop =
                  activeGroupDropLinkId !== null &&
                  entry.subGroup.links.some((l) => l.id === activeGroupDropLinkId);

                return (
                  <TabSubGroup
                    key={entry.subGroup.key}
                    subGroup={entry.subGroup}
                    groupId={group.id}
                    density={cardDensity}
                    draggedLinkId={subDraggedLinkId}
                    highlightedLinkId={subHighlightedLinkId}
                    activeDropLinkId={subHasDrop ? activeGroupDropLinkId : null}
                    activeDropPosition={subHasDrop ? activeGroupDropPosition : null}
                    onUpdateLinkMeta={onUpdateLinkMeta}
                    onDelete={onDeleteLink}
                    onDragEnd={onLinkDragEnd}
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
                  isDragging={laneDraggedLinkId === entry.link.id}
                  isHighlighted={laneHighlightedLinkId === entry.link.id}
                  dropPosition={
                    activeGroupDropLinkId === entry.link.id &&
                    laneDraggedLinkId !== entry.link.id
                      ? activeGroupDropPosition
                      : null
                  }
                  onUpdateLinkMeta={onUpdateLinkMeta}
                  onDelete={onDeleteLink}
                  onDragEnd={onLinkDragEnd}
                  onDragOverLink={onDragOverLink}
                  onDropOnLink={onDropOnLink}
                />
              );
            })}

            {isDropTarget && !activeGroupDropLinkId && (
              <div className="rounded-md border border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] px-3 py-2 text-center text-[11px] font-medium text-[var(--tf-accent-text)]">
                {t.board.dropToAdd(group.name)}
              </div>
            )}
          </SortableContext>
        )}
      </div>
    </section>
  );
});
