'use client';

import React from 'react';
import { ChevronLeft, ChevronRight, PanelLeftOpen } from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useWorkspaceDndActive } from '@/components/WorkspaceDndProvider';
import { Folder, TabGroupColor } from '@/lib/types';
import {
  getTabGroupCssVars,
  TabGroupStyleEntry,
} from '@/components/kanban/tab-group-styles';
import type { LaneClusterEntry } from '@/components/kanban/LaneColumn';

interface BottomNavFolderButtonProps {
  group: Folder;
  parentPath?: string | null;
  style: TabGroupStyleEntry;
  count: number;
  countTooltip: string;
  isSelected: boolean;
  isNativeDropTarget: boolean;
  onSelectGroup: (group: Folder) => void;
  onDragOverGroup: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onDragLeaveGroup: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onDropOnGroup: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
}

const BottomNavFolderButton = React.memo(function BottomNavFolderButton({
  group,
  parentPath,
  style,
  count,
  countTooltip,
  isSelected,
  isNativeDropTarget,
  onSelectGroup,
  onDragOverGroup,
  onDragLeaveGroup,
  onDropOnGroup,
}: BottomNavFolderButtonProps) {
  const { activeLink } = useWorkspaceDndActive();
  const { setNodeRef, isOver } = useDroppable({
    id: `bottom-folder:${group.id}`,
    data: { type: 'folder', folderId: group.id, folder: group },
  });

  const isDropTarget =
    isNativeDropTarget || (Boolean(activeLink) && isOver);
  const fullLabel = parentPath ? `${parentPath} / ${group.name}` : group.name;

  return (
    <button
      ref={setNodeRef}
      type="button"
      style={getTabGroupCssVars(style)}
      data-selected={isSelected && !isDropTarget ? 'true' : undefined}
      aria-pressed={isSelected}
      title={`${fullLabel} (${countTooltip})`}
      onClick={() => onSelectGroup(group)}
      onDragOver={(e) => onDragOverGroup(e, group.id)}
      onDragLeave={(e) => onDragLeaveGroup(e, group.id)}
      onDrop={(e) => onDropOnGroup(e, group.id)}
      className={`tf-bottom-nav-group inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 touch:px-3 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm tf-press whitespace-nowrap shrink-0 border transition-[color,background-color,border-color,scale] duration-150 ease-out ${
        isDropTarget
          ? 'border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)] font-medium scale-[1.02] ring-1 ring-[var(--tf-accent)]'
          : isSelected
          ? 'font-semibold'
          : 'font-medium text-[var(--tf-text-secondary)]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`w-2.5 h-2.5 rounded-full shrink-0 ${style.dot}`}
      />
      <span
        className={
          parentPath
            ? 'max-w-[164px] sm:max-w-[200px] truncate'
            : 'max-w-[120px] sm:max-w-[148px] truncate'
        }
      >
        {parentPath && (
          <span
            className={
              isSelected && !isDropTarget
                ? 'text-current font-normal'
                : 'text-[var(--tf-text-muted)] font-normal'
            }
          >
            {parentPath} /{' '}
          </span>
        )}
        <span>{group.name}</span>
      </span>
      <span className="tf-tabular">{count}</span>
    </button>
  );
});

export interface BoardBottomNavProps {
  folders: Folder[];
  activeFolderId: string | null;
  dragOverGroupId: string | null;
  groupStyles: Record<TabGroupColor, TabGroupStyleEntry>;
  groupedClusterMap: Map<string, LaneClusterEntry>;
  folderCountById?: ReadonlyMap<string, number>;
  folderParentPathMap: Map<string, string>;
  bottomNavListRef: React.RefObject<HTMLDivElement | null>;
  isMobileDrawerOpen?: boolean;
  onOpenMobileDrawer?: () => void;
  mobileDrawerTriggerRef?: React.RefObject<HTMLButtonElement | null>;
  onWheel: (e: React.WheelEvent<HTMLElement>) => void;
  onScrollBoardBy: (deltaX: number) => void;
  onSelectGroup: (group: Folder) => void;
  onDragOverGroup: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onDragLeaveGroup: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
  onDropOnGroup: (e: React.DragEvent<HTMLElement>, groupId: string) => void;
}

export function BoardBottomNav({
  folders,
  activeFolderId,
  dragOverGroupId,
  groupStyles,
  groupedClusterMap,
  folderCountById,
  folderParentPathMap,
  bottomNavListRef,
  isMobileDrawerOpen = false,
  onOpenMobileDrawer,
  mobileDrawerTriggerRef,
  onWheel,
  onScrollBoardBy,
  onSelectGroup,
  onDragOverGroup,
  onDragLeaveGroup,
  onDropOnGroup,
}: BoardBottomNavProps) {
  const t = useLanguageStore((s) => s.t);

  if (folders.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] sm:bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-3 sm:px-4">
      <nav
        aria-label={t.board.bottomNavAria}
        onWheel={onWheel}
        className="pointer-events-auto flex items-center gap-1 p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover max-w-[min(100%,calc(100vw-1.5rem))]"
      >
        {onOpenMobileDrawer && (
          <button
            ref={mobileDrawerTriggerRef}
            type="button"
            data-testid="mobile-sidebar-trigger"
            aria-expanded={Boolean(isMobileDrawerOpen)}
            aria-controls="sidebar-drawer"
            aria-label={`${t.sidebar.expandSidebar} (${t.commandPalette.sectionGroups}: ${folders.length})`}
            title={t.sidebar.expandSidebar}
            onClick={onOpenMobileDrawer}
            className="md:hidden min-w-[44px] min-h-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-[var(--tf-radius-md)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium transition-colors duration-150 ease-out tf-press shrink-0"
          >
            <PanelLeftOpen
              className={`w-4 h-4 shrink-0 ${
                isMobileDrawerOpen
                  ? 'text-[var(--tf-accent)]'
                  : 'text-[var(--tf-text-secondary)]'
              }`}
              aria-hidden="true"
            />
            <span className="tf-tabular text-[var(--tf-text-secondary)]">
              {folders.length}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onScrollBoardBy(-320)}
          aria-label={t.board.scrollLeftAria}
          title={t.board.scrollLeftTitle}
          className={`${
            onOpenMobileDrawer ? 'hidden md:inline-flex' : 'inline-flex'
          } min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 items-center justify-center rounded-[var(--tf-radius-md)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press shrink-0`}
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </button>

        <span
          aria-hidden="true"
          className="w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <div
          ref={bottomNavListRef}
          className="min-w-0 flex-1 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          {folders.map((group) => {
            const colorKey: TabGroupColor = group.color ?? 'blue';
            const style = groupStyles[colorKey] ?? groupStyles.blue;
            const count =
              folderCountById?.get(group.id) ??
              groupedClusterMap.get(group.id)?.groupLinks.length ??
              0;

            return (
              <BottomNavFolderButton
                key={group.id}
                group={group}
                parentPath={folderParentPathMap.get(group.id) ?? null}
                style={style}
                count={count}
                countTooltip={t.sidebar.formatTabCount(count)}
                isSelected={activeFolderId === group.id}
                isNativeDropTarget={dragOverGroupId === group.id}
                onSelectGroup={onSelectGroup}
                onDragOverGroup={onDragOverGroup}
                onDragLeaveGroup={onDragLeaveGroup}
                onDropOnGroup={onDropOnGroup}
              />
            );
          })}
        </div>

        <span
          aria-hidden="true"
          className="w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <button
          type="button"
          onClick={() => onScrollBoardBy(320)}
          aria-label={t.board.scrollRightAria}
          title={t.board.scrollRightTitle}
          className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 inline-flex items-center justify-center rounded-[var(--tf-radius-md)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press shrink-0"
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </nav>
    </div>
  );
}
