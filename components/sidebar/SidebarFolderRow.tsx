'use client';

import React from 'react';
import {
  ChevronRight,
  FolderPlus,
  GripVertical,
  MoreVertical,
  Pin,
  Trash2,
} from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useWorkspaceDndActive } from '@/components/WorkspaceDndProvider';
import {
  getTabGroupCssVars,
  TabGroupStyleEntry,
} from '@/components/kanban/tab-group-styles';
import { Folder } from '@/lib/types';
import { MAX_FOLDER_NAME_BYTES, truncateUtf8 } from '@/lib/kanban-rules';

const SORTABLE_TRANSITION = {
  duration: 200,
  easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
};

const INCOMPATIBLE_FOLDER_DRAG_DISABLED = { droppable: true };

export interface SidebarFolderRowProps {
  folder: Folder;
  style: TabGroupStyleEntry;
  count: number;
  depth?: number;
  hasChildren?: boolean;
  isTreeExpanded?: boolean;
  isHiddenInCollapsedTree?: boolean;
  isCollapsed: boolean;
  isSelected: boolean;
  isNativeDropTarget: boolean;
  isEditing: boolean;
  editingName: string;
  isConfirmingDelete: boolean;
  isRowMenuOpen: boolean;
  canAddSubgroup: boolean;
  collapsedTitle: string;
  dragGroupTitle: string;
  toggleTreeExpandAria: string;
  editGroupNameAria: string;
  editGroupNameTitle: string;
  groupActionsAria: string;
  deleteGroupAria: string;
  deleteGroupTitle: string;
  addSubfolderAria: string;
  addSubfolderTitle: string;
  maxDepthReachedTitle: string;
  onToggleTreeExpand: (folderId: string) => void;
  onToggleRowMenu: (folderId: string, triggerEl: HTMLButtonElement) => void;
  onStartAddSubfolder: (parentFolderId: string) => void;
  onFocusGroupOnBoard: (folderId: string) => void;
  onStartEditing: (folder: Folder) => void;
  onChangeEditingName: (val: string) => void;
  onCommitEditing: (folderId: string) => void;
  onCancelEditing: (folder: Folder) => void;
  onRequestDelete: (folderId: string) => void;
  onNativeDragOver: (e: React.DragEvent<HTMLElement>, folderId: string) => void;
  onNativeDragLeave: (e: React.DragEvent<HTMLElement>) => void;
  onNativeDrop: (e: React.DragEvent<HTMLElement>, folderId: string) => void;
}

export const SidebarFolderRow = React.memo(function SidebarFolderRow({
  folder,
  style,
  count,
  depth = 0,
  hasChildren = false,
  isTreeExpanded = true,
  isHiddenInCollapsedTree = false,
  isCollapsed,
  isSelected,
  isNativeDropTarget,
  isEditing,
  editingName,
  isConfirmingDelete,
  isRowMenuOpen,
  canAddSubgroup,
  collapsedTitle,
  dragGroupTitle,
  toggleTreeExpandAria,
  editGroupNameAria,
  editGroupNameTitle,
  groupActionsAria,
  deleteGroupAria,
  deleteGroupTitle,
  addSubfolderAria,
  addSubfolderTitle,
  maxDepthReachedTitle,
  onToggleTreeExpand,
  onToggleRowMenu,
  onStartAddSubfolder,
  onFocusGroupOnBoard,
  onStartEditing,
  onChangeEditingName,
  onCommitEditing,
  onCancelEditing,
  onRequestDelete,
  onNativeDragOver,
  onNativeDragLeave,
  onNativeDrop,
}: SidebarFolderRowProps) {
  const { activeLink, activeFolder } = useWorkspaceDndActive();
  const titleBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const isComposingRef = React.useRef(false);
  // Keep sidebar folder reordering within the same parent level so board order never scrambles.
  const isIncompatibleFolderDrag =
    activeFolder !== null &&
    activeFolder.id !== folder.id &&
    (activeFolder.parent_id ?? null) !== (folder.parent_id ?? null);

  const sortableData = React.useMemo(
    () => ({
      type: 'sidebar-folder',
      folderId: folder.id,
      folder,
    }),
    [folder]
  );

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({
    id: `sidebar-folder:${folder.id}`,
    disabled:
      isHiddenInCollapsedTree || isEditing
        ? true
        : isIncompatibleFolderDrag
        ? INCOMPATIBLE_FOLDER_DRAG_DISABLED
        : false,
    transition: SORTABLE_TRANSITION,
    data: sortableData,
  });

  const sortableStyle: React.CSSProperties = {
    ...getTabGroupCssVars(style),
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isDndDropTarget = Boolean(activeLink) && isOver;
  const isDropTarget = isNativeDropTarget || isDndDropTarget;

  if (isCollapsed) {
    return (
      <button
        ref={setNodeRef}
        style={sortableStyle}
        id={`sidebar-folder-${folder.id}`}
        type="button"
        data-selected={isSelected && !isDropTarget ? 'true' : undefined}
        onClick={() => onFocusGroupOnBoard(folder.id)}
        onDragOver={(e) => onNativeDragOver(e, folder.id)}
        onDragLeave={onNativeDragLeave}
        onDrop={(e) => onNativeDrop(e, folder.id)}
        title={collapsedTitle}
        aria-label={collapsedTitle}
        aria-current={isSelected ? 'page' : undefined}
        className={`tf-sidebar-folder-collapsed w-full ${
          depth > 0 ? 'h-[var(--tf-ctl-sm)]' : 'h-[var(--tf-ctl-lg)]'
        } touch:min-w-[44px] touch:min-h-[44px] touch:h-11 flex items-center justify-center rounded-[var(--tf-radius-md)] transition-colors duration-150 border tf-press ${
          isDropTarget
            ? 'bg-[var(--tf-accent-soft)] border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]'
            : isSelected
            ? 'text-[var(--tf-text)]'
            : 'border-transparent text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
        }`}
      >
        <span
          className={`inline-flex items-center justify-center ${
            depth === 1 ? 'pl-2' : depth >= 2 ? 'pl-3.5' : ''
          }`}
        >
          {depth > 0 && (
            <span
              aria-hidden="true"
              className="w-1.5 h-px bg-[var(--tf-border-strong)] mr-1 shrink-0"
            />
          )}
          <span
            aria-hidden="true"
            className={`${
              depth > 0 ? 'w-2.5 h-2.5' : 'w-3 h-3'
            } rounded-full shrink-0 ${style.dot}`}
          />
        </span>
      </button>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={sortableStyle}
      id={`sidebar-folder-${folder.id}`}
      data-selected={
        isSelected && !isDragging && !isDropTarget ? 'true' : undefined
      }
      onDragOver={(e) => onNativeDragOver(e, folder.id)}
      onDragLeave={onNativeDragLeave}
      onDrop={(e) => onNativeDrop(e, folder.id)}
      className={`tf-sidebar-folder group flex items-center justify-between rounded-[var(--tf-radius-md)] transition-colors duration-150 border-l-[3px] ${
        isDragging
          ? 'opacity-50 border-l-[var(--tf-accent)] bg-[var(--tf-card)]'
          : isDropTarget
          ? 'bg-[var(--tf-accent-soft)] border-l-[var(--tf-accent)] text-[var(--tf-text)] ring-1 ring-inset ring-[var(--tf-accent)]'
          : isSelected
          ? 'font-semibold'
          : 'border-l-transparent text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] font-medium'
      }`}
    >
      <div className="flex-1 flex items-center justify-between pl-1 pr-0.5 py-0.5 md:py-1 touch:py-0.5 tf-text-sm min-w-0">
        <span className="flex items-center gap-1 min-w-0 flex-1">
          <button
            ref={setActivatorNodeRef}
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`${dragGroupTitle}: ${folder.name}`}
            title={dragGroupTitle}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              listeners?.onKeyDown?.(e);
            }}
            className="hidden md:inline-flex touch:hidden items-center justify-center w-6 h-6 min-w-6 min-h-6 rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card)] shrink-0 cursor-grab active:cursor-grabbing touch-none tf-press"
          >
            <GripVertical
              className="w-3.5 h-3.5 text-[var(--tf-text-muted)] opacity-80 group-hover:opacity-100 transition-opacity duration-150"
              aria-hidden="true"
            />
          </button>

          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleTreeExpand(folder.id);
              }}
              aria-expanded={isTreeExpanded}
              aria-label={toggleTreeExpandAria}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-6 md:min-h-6 md:w-6 md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card)] transition-colors duration-150 tf-press shrink-0"
            >
              <ChevronRight
                className={`w-3.5 h-3.5 transition-transform duration-200 ease-out ui-ease ${
                  isTreeExpanded ? 'rotate-90' : ''
                }`}
                aria-hidden="true"
              />
            </button>
          ) : null}

          <span
            aria-hidden="true"
            className={`w-2.5 h-2.5 rounded-full shrink-0 ml-1 md:ml-0 touch:ml-1 ${style.dot}`}
          />
          {isEditing ? (
            <input
              type="text"
              autoFocus
              maxLength={MAX_FOLDER_NAME_BYTES}
              value={editingName}
              onClick={(e) => e.stopPropagation()}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                onChangeEditingName(
                  truncateUtf8(e.currentTarget.value, MAX_FOLDER_NAME_BYTES)
                );
              }}
              onChange={(e) => {
                const raw = e.target.value;
                const isComposing =
                  isComposingRef.current ||
                  Boolean((e.nativeEvent as InputEvent).isComposing);
                onChangeEditingName(
                  isComposing ? raw : truncateUtf8(raw, MAX_FOLDER_NAME_BYTES)
                );
              }}
              onBlur={() => {
                isComposingRef.current = false;
                onCommitEditing(folder.id);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                  requestAnimationFrame(() => {
                    if (titleBtnRef.current?.isConnected) {
                      titleBtnRef.current.focus();
                    }
                  });
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onCancelEditing(folder);
                  e.currentTarget.blur();
                  requestAnimationFrame(() => {
                    if (titleBtnRef.current?.isConnected) {
                      titleBtnRef.current.focus();
                    }
                  });
                }
              }}
              aria-label={editGroupNameAria}
              className="w-full min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] bg-[var(--tf-card)] tf-text-body font-medium text-[var(--tf-text)] truncate rounded-[var(--tf-radius-sm)] px-1.5 py-1 md:py-0.5 touch:py-1 border border-[var(--tf-accent)] transition-colors duration-150 cursor-text"
            />
          ) : (
            <button
              ref={titleBtnRef}
              type="button"
              onClick={() => onFocusGroupOnBoard(folder.id)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onStartEditing(folder);
              }}
              onKeyDown={(e) => {
                if (e.key === 'F2') {
                  e.preventDefault();
                  onStartEditing(folder);
                }
              }}
              title={editGroupNameTitle}
              aria-current={isSelected ? 'page' : undefined}
              className="w-full min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] text-left bg-transparent tf-text-sm text-inherit truncate rounded-[var(--tf-radius-sm)] px-1.5 md:px-1 touch:px-1.5 py-2 md:py-1 touch:py-2 border border-transparent hover:border-[var(--tf-border)] transition-colors duration-150 tf-press inline-flex items-center gap-1"
            >
              {folder.pinned && (
                <Pin
                  className="w-3 h-3 text-[var(--tf-accent)] shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="truncate">{folder.name}</span>
            </button>
          )}
        </span>
        <span
          className={`tf-text-sm tf-tabular font-normal ml-1 shrink-0 ${
            isSelected && !isDragging && !isDropTarget
              ? 'text-current'
              : 'text-[var(--tf-text-muted)]'
          }`}
        >
          {count}
        </span>
      </div>

      <div className="flex items-center shrink-0 pr-0.5">
        <button
          type="button"
          disabled={!canAddSubgroup}
          onClick={(e) => {
            e.stopPropagation();
            if (canAddSubgroup) {
              onStartAddSubfolder(folder.id);
            }
          }}
          aria-label={canAddSubgroup ? addSubfolderAria : maxDepthReachedTitle}
          title={canAddSubgroup ? addSubfolderTitle : maxDepthReachedTitle}
          className="hidden md:inline-flex touch:hidden md:opacity-0 md:w-0 md:overflow-hidden md:group-hover:w-[var(--tf-ctl-sm)] md:group-hover:opacity-100 md:group-focus-within:w-[var(--tf-ctl-sm)] md:group-focus-within:opacity-100 md:focus-visible:w-[var(--tf-ctl-sm)] md:focus-visible:opacity-100 items-center justify-center md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-sm)] rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card)] disabled:opacity-50 transition-[opacity,color,background-color] duration-150 tf-press shrink-0"
        >
          <FolderPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRequestDelete(folder.id);
          }}
          aria-label={deleteGroupAria}
          title={deleteGroupTitle}
          className={`hidden md:inline-flex touch:hidden items-center justify-center md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-sm)] rounded-[var(--tf-radius-sm)] transition-[opacity,color,background-color] duration-150 tf-press shrink-0 ${
            isConfirmingDelete
              ? 'md:w-[var(--tf-ctl-sm)] md:opacity-100 text-[var(--tf-danger)] bg-[var(--tf-danger-soft)]'
              : 'md:opacity-0 md:w-0 md:overflow-hidden md:group-hover:w-[var(--tf-ctl-sm)] md:group-hover:opacity-100 md:group-focus-within:w-[var(--tf-ctl-sm)] md:group-focus-within:opacity-100 md:focus-visible:w-[var(--tf-ctl-sm)] md:focus-visible:opacity-100 text-[var(--tf-text-muted)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-card)]'
          }`}
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid={`sidebar-folder-actions-${folder.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleRowMenu(folder.id, e.currentTarget);
          }}
          aria-haspopup="menu"
          aria-expanded={isRowMenuOpen}
          aria-label={groupActionsAria}
          title={groupActionsAria}
          className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] transition-colors duration-150 tf-press shrink-0 ${
            isRowMenuOpen
              ? 'text-[var(--tf-text)] bg-[var(--tf-card)]'
              : isConfirmingDelete
              ? 'text-[var(--tf-danger)] bg-[var(--tf-danger-soft)] md:text-[var(--tf-text-muted)] md:bg-transparent touch:text-[var(--tf-danger)] touch:bg-[var(--tf-danger-soft)]'
              : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card)]'
          }`}
        >
          <MoreVertical
            className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  );
});
