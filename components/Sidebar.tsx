'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Download,
  FileCode2,
  FileJson2,
  Folder as FolderIcon,
  FolderPlus,
  GripVertical,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useWorkspaceDnd } from '@/components/WorkspaceDndProvider';
import { ColorSwatchPicker } from '@/components/ColorSwatchPicker';
import {
  getTabGroupCssVars,
  getTabGroupStyles,
  TabGroupStyleEntry,
} from '@/components/kanban/tab-group-styles';
import { Folder, LinkStatus, TabGroupColor } from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import {
  MAX_FOLDER_DEPTH,
  MAX_FOLDER_NAME_BYTES,
  canSetFolderParent,
  getDescendantFolderIds,
  getFolderAncestors,
  sanitizeFolderNameInput,
} from '@/lib/kanban-rules';
import {
  createFoldersFromParsedDrop,
  findDraggedInternalLink,
  moveLinkToNewDefaultGroup,
  ParsedTabGroupDrop,
  parseTabGroupFromDataTransferAsync,
  pickNextTabGroupColor,
  scrollToBoardColumn,
} from '@/lib/tab-group-drop';

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export interface SidebarProps {
  isMobileDrawerOpen?: boolean;
  onMobileDrawerOpenChange?: (open: boolean) => void;
  mobileDrawerTriggerRef?: React.RefObject<HTMLButtonElement | null>;
}

interface SidebarFolderRowProps {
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

const SidebarFolderRow = React.memo(function SidebarFolderRow({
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
  const { overFolderId, activeLink, activeFolder } = useWorkspaceDnd();
  // Keep sidebar folder reordering within the same parent level so board order never scrambles.
  const isIncompatibleFolderDrag =
    activeFolder !== null &&
    activeFolder.id !== folder.id &&
    (activeFolder.parent_id ?? null) !== (folder.parent_id ?? null);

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
        ? { droppable: true }
        : false,
    transition: {
      duration: 200,
      easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
    },
    data: {
      type: 'sidebar-folder',
      folderId: folder.id,
      folder,
    },
  });

  const sortableStyle: React.CSSProperties = {
    ...getTabGroupCssVars(style),
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isDndDropTarget =
    Boolean(activeLink) && (overFolderId === folder.id || isOver);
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
            className="hidden md:inline-flex touch:hidden items-center justify-center p-0.5 rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card)] shrink-0 cursor-grab active:cursor-grabbing touch-none tf-press"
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
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-5 md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card)] transition-colors duration-150 tf-press shrink-0"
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
              onChange={(e) => onChangeEditingName(e.target.value)}
              onBlur={() => onCommitEditing(folder.id)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onCancelEditing(folder);
                  e.currentTarget.blur();
                }
              }}
              aria-label={editGroupNameAria}
              className="w-full min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] bg-[var(--tf-card)] tf-text-body font-medium text-[var(--tf-text)] truncate rounded-[var(--tf-radius-sm)] px-1.5 py-1 md:py-0.5 touch:py-1 border border-[var(--tf-accent)] transition-colors duration-150 cursor-text"
            />
          ) : (
            <button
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
              className="w-full min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] text-left bg-transparent tf-text-sm text-inherit truncate rounded-[var(--tf-radius-sm)] px-1.5 md:px-1 touch:px-1.5 py-2 md:py-1 touch:py-2 border border-transparent hover:border-[var(--tf-border)] transition-colors duration-150 tf-press"
            >
              {folder.name}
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
          data-testid={`sidebar-folder-actions-${folder.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleRowMenu(folder.id, e.currentTarget);
          }}
          aria-haspopup="menu"
          aria-expanded={isRowMenuOpen}
          aria-label={groupActionsAria}
          title={groupActionsAria}
          className={`inline-flex md:hidden touch:inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-[var(--tf-radius-sm)] transition-colors duration-150 tf-press shrink-0 ${
            isConfirmingDelete
              ? 'text-[var(--tf-danger)] bg-[var(--tf-danger-soft)]'
              : isRowMenuOpen
              ? 'text-[var(--tf-text)] bg-[var(--tf-card)]'
              : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card)]'
          }`}
        >
          <MoreVertical className="w-4 h-4 shrink-0" aria-hidden="true" />
        </button>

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
          className="hidden md:inline-flex touch:hidden md:opacity-0 md:w-0 md:overflow-hidden md:group-hover:w-[var(--tf-ctl-sm)] md:group-hover:opacity-100 md:group-focus-within:w-[var(--tf-ctl-sm)] md:group-focus-within:opacity-100 md:focus-visible:w-[var(--tf-ctl-sm)] md:focus-visible:opacity-100 items-center justify-center md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-sm)] rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card)] disabled:opacity-40 transition-[opacity,color,background-color] duration-150 tf-press shrink-0"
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
          className={`hidden md:inline-flex touch:hidden items-center justify-center md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] rounded-[var(--tf-radius-sm)] transition-colors duration-150 tf-press shrink-0 ${
            isConfirmingDelete
              ? 'text-[var(--tf-danger)] bg-[var(--tf-danger-soft)]'
              : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-card)]'
          }`}
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});

function SidebarSubtreeReveal({
  isOpen,
  children,
}: {
  isOpen: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className="tf-collapsible ui-ease"
      data-open={isOpen ? 'true' : 'false'}
      aria-hidden={!isOpen || undefined}
      inert={!isOpen}
    >
      <div className="tf-collapsible-inner ui-ease">{children}</div>
    </div>
  );
}

export function Sidebar({
  isMobileDrawerOpen: controlledMobileDrawerOpen,
  onMobileDrawerOpenChange,
  mobileDrawerTriggerRef: externalMobileDrawerTriggerRef,
}: SidebarProps = {}) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const isLoading = useLinkStore((s) => s.isLoading);
  const errorMessage = useLinkStore((s) => s.errorMessage);
  const clearError = useLinkStore((s) => s.clearError);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const createFolder = useLinkStore((s) => s.createFolder);
  const createFolderWithLinks = useLinkStore((s) => s.createFolderWithLinks);
  const importWorkspaceBackup = useLinkStore((s) => s.importWorkspaceBackup);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const reorderFolders = useLinkStore((s) => s.reorderFolders);
  const deleteFolder = useLinkStore((s) => s.deleteFolder);
  const addLink = useLinkStore((s) => s.addLink);
  const reorderLink = useLinkStore((s) => s.reorderLink);

  const { mode } = useThemeStore();
  const { t } = useLanguageStore();
  const { isOverNewGroupZone } = useWorkspaceDnd();
  const { setNodeRef: setSidebarNewGroupNodeRef, isOver: isDndOverSidebarNew } =
    useDroppable({
      id: 'sidebar-new-group-drop',
      data: { type: 'new-group' },
    });
  const groupStyles = useMemo(() => getTabGroupStyles(mode), [mode]);

  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(false);
  const [uncontrolledMobileDrawerOpen, setUncontrolledMobileDrawerOpen] =
    useState(false);
  const isMobileDrawerControlled = controlledMobileDrawerOpen !== undefined;
  const isMobileDrawerOpen = isMobileDrawerControlled
    ? controlledMobileDrawerOpen
    : uncontrolledMobileDrawerOpen;
  const setIsMobileDrawerOpen = useCallback(
    (next: boolean) => {
      if (!isMobileDrawerControlled) {
        setUncontrolledMobileDrawerOpen(next);
      }
      onMobileDrawerOpenChange?.(next);
    },
    [isMobileDrawerControlled, onMobileDrawerOpenChange]
  );

  const [isDrawerMounted, setIsDrawerMounted] = useState(isMobileDrawerOpen);
  const [isDrawerVisualOpen, setIsDrawerVisualOpen] = useState(false);
  const showMobileDrawerPortal = isMobileDrawerOpen || isDrawerMounted;
  const isCollapsed = !showMobileDrawerPortal && isDesktopCollapsed;
  const [isAddingGroup, setIsAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [showEmptyGroupNameError, setShowEmptyGroupNameError] = useState(false);
  const [newGroupParentId, setNewGroupParentId] = useState<string | null>(null);
  const [newGroupColor, setNewGroupColor] = useState<TabGroupColor>('blue');
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Record<string, boolean>>({});

  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<
    string | null
  >(null);
  const [deleteModalSnapshot, setDeleteModalSnapshot] = useState<{
    folder: Folder;
    subgroupCount: number;
    tabCount: number;
  } | null>(null);
  const [openRowMenuFolderId, setOpenRowMenuFolderId] = useState<string | null>(
    null
  );
  const [rowMenuSnapshot, setRowMenuSnapshot] = useState<{
    folder: Folder;
    canAddSubgroup: boolean;
  } | null>(null);
  const [rowMenuPos, setRowMenuPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
    placeAbove: boolean;
  } | null>(null);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [exportMenuPos, setExportMenuPos] = useState<{
    left: number;
    bottom: number;
    width: number;
  } | null>(null);
  const [exportFeedback, setExportFeedback] = useState<
    'idle' | 'success' | 'error'
  >('idle');

  const internalMobileDrawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeMobileDrawerTriggerRef =
    externalMobileDrawerTriggerRef ?? internalMobileDrawerTriggerRef;
  const desktopExpandBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerCollapseBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerContainerRef = useRef<HTMLDivElement | null>(null);
  const drawerCloseTimerRef = useRef<number | null>(null);
  const pendingMobileFocusRestoreRef = useRef(false);
  const newGroupTriggerRef = useRef<HTMLButtonElement | null>(null);
  const newGroupInputRef = useRef<HTMLInputElement | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);
  const deleteCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const deleteModalReturnFocusRef = useRef<HTMLElement | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);
  const rowMenuTriggerElRef = useRef<HTMLButtonElement | null>(null);
  const prevWindowWidthRef = useRef<number | null>(null);
  const isMobileDrawerOpenRef = useRef(isMobileDrawerOpen);
  const exportTriggerRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const exportFeedbackTimerRef = useRef<number | null>(null);
  const cancelledEditRef = useRef(false);
  const editingNameRef = useRef('');

  useEffect(() => {
    isMobileDrawerOpenRef.current = isMobileDrawerOpen;
  }, [isMobileDrawerOpen]);

  const clearDrawerCloseTimer = useCallback(() => {
    if (drawerCloseTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(drawerCloseTimerRef.current);
      drawerCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearDrawerCloseTimer();
    if (isMobileDrawerOpen) {
      setIsDrawerMounted(true);
      const frame = requestAnimationFrame(() => {
        // Commit the closed off-screen transform before toggling data-open so the slide transition runs.
        void drawerContainerRef.current?.offsetWidth;
        setIsDrawerVisualOpen(true);
      });
      return () => cancelAnimationFrame(frame);
    }
    setIsDrawerVisualOpen(false);
    if (!isDrawerMounted) return;
    drawerCloseTimerRef.current = window.setTimeout(() => {
      drawerCloseTimerRef.current = null;
      setIsDrawerMounted(false);
    }, 290);
    return clearDrawerCloseTimer;
  }, [isMobileDrawerOpen, isDrawerMounted, clearDrawerCloseTimer]);

  const hasExportableData = links.length > 0 || folders.length > 0;

  const openMobileDrawer = useCallback(() => {
    setIsMobileDrawerOpen(true);
  }, [setIsMobileDrawerOpen]);

  useEffect(() => {
    if (!isMobileDrawerOpen || !isDrawerVisualOpen) return;
    const frame = requestAnimationFrame(() => {
      drawerCollapseBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isMobileDrawerOpen, isDrawerVisualOpen]);

  useEffect(() => {
    if (isMobileDrawerOpen) {
      pendingMobileFocusRestoreRef.current = false;
      return;
    }
    if (!pendingMobileFocusRestoreRef.current) return;

    let frame = 0;
    let attempts = 0;
    const MAX_ATTEMPTS = 20;

    // Wait until page-level <main inert> clears after tabflow:external-modal delta -1 before focusing trigger.
    const tryRestoreFocus = () => {
      if (
        !pendingMobileFocusRestoreRef.current ||
        isMobileDrawerOpenRef.current
      ) {
        return;
      }
      const trigger = activeMobileDrawerTriggerRef.current;
      if (trigger?.isConnected && !trigger.closest('[inert]')) {
        trigger.focus();
        if (document.activeElement === trigger) {
          pendingMobileFocusRestoreRef.current = false;
          return;
        }
      }
      attempts += 1;
      if (attempts < MAX_ATTEMPTS) {
        frame = requestAnimationFrame(tryRestoreFocus);
      } else {
        pendingMobileFocusRestoreRef.current = false;
      }
    };

    frame = requestAnimationFrame(tryRestoreFocus);
    return () => cancelAnimationFrame(frame);
  }, [isMobileDrawerOpen, activeMobileDrawerTriggerRef]);

  const handleExpandDesktopSidebar = useCallback(() => {
    setIsDesktopCollapsed(false);
    requestAnimationFrame(() => {
      drawerCollapseBtnRef.current?.focus();
    });
  }, []);

  const closeSidebar = useCallback(
    (restoreFocus = false) => {
      const isMobile =
        isMobileDrawerOpenRef.current ||
        (typeof window !== 'undefined' && window.innerWidth < 768);
      if (isMobile) {
        pendingMobileFocusRestoreRef.current = restoreFocus;
        setIsMobileDrawerOpen(false);
        return;
      }
      setIsDesktopCollapsed(true);
      if (!restoreFocus) return;
      requestAnimationFrame(() => {
        desktopExpandBtnRef.current?.focus();
      });
    },
    [setIsMobileDrawerOpen]
  );

  const closeRowMenu = useCallback((restoreFocus = false) => {
    setOpenRowMenuFolderId(null);
    if (restoreFocus) {
      const trigger = rowMenuTriggerElRef.current;
      requestAnimationFrame(() => {
        if (trigger?.isConnected) {
          trigger.focus();
        }
      });
    }
  }, []);

  const handleToggleRowMenu = useCallback(
    (folderId: string, triggerEl: HTMLButtonElement) => {
      setIsExportMenuOpen(false);
      if (openRowMenuFolderId === folderId) {
        setOpenRowMenuFolderId(null);
        return;
      }
      if (typeof window === 'undefined') return;
      const latestFolders = useLinkStore.getState().folders;
      const targetFolder = latestFolders.find((f) => f.id === folderId) ?? null;
      if (!targetFolder) return;
      const rect = triggerEl.getBoundingClientRect();
      const menuWidth = 200;
      const approxHeight = 156;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.max(
        8,
        Math.min(rect.right - menuWidth, vw - menuWidth - 8)
      );
      const spaceBelow = vh - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const placeAbove = spaceBelow < approxHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(120, placeAbove ? spaceAbove : spaceBelow);
      rowMenuTriggerElRef.current = triggerEl;
      setRowMenuSnapshot({
        folder: targetFolder,
        canAddSubgroup: canSetFolderParent(
          latestFolders,
          null,
          targetFolder.id,
          MAX_FOLDER_DEPTH
        ),
      });
      setRowMenuPos({
        left,
        ...(placeAbove
          ? { bottom: Math.max(8, vh - rect.top + 6) }
          : { top: Math.max(8, rect.bottom + 6) }),
        maxHeight,
        placeAbove,
      });
      setOpenRowMenuFolderId(folderId);
    },
    [openRowMenuFolderId]
  );

  const requestDeleteFolder = useCallback((folderId: string) => {
    deleteModalReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const latestState = useLinkStore.getState();
    const targetFolder =
      latestState.folders.find((f) => f.id === folderId) ?? null;
    if (targetFolder) {
      const ids = getDescendantFolderIds(latestState.folders, targetFolder.id);
      setDeleteModalSnapshot({
        folder: targetFolder,
        subgroupCount: Math.max(0, ids.size - 1),
        tabCount: latestState.links.filter(
          (l) => l.folder_id && ids.has(l.folder_id)
        ).length,
      });
    }
    setConfirmDeleteFolderId(folderId);
  }, []);

  const closeDeleteModal = useCallback((restoreFocus = true) => {
    setConfirmDeleteFolderId(null);
    const target = deleteModalReturnFocusRef.current;
    deleteModalReturnFocusRef.current = null;
    if (restoreFocus && target) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (target.isConnected) {
            target.focus();
          }
        });
      });
    }
  }, []);

  const computeExportMenuPosition = useCallback(() => {
    const trigger = exportTriggerRef.current;
    if (!trigger || typeof window === 'undefined') return null;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(284, Math.max(228, window.innerWidth - 16));
    const left = isCollapsed
      ? Math.max(8, Math.min(rect.right + 8, window.innerWidth - width - 8))
      : Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const anchorY = isCollapsed ? rect.bottom : rect.top - 6;
    const bottom = Math.max(8, Math.min(window.innerHeight - anchorY, window.innerHeight - 120));
    return { left, bottom, width };
  }, [isCollapsed]);

  const closeExportMenu = useCallback((restoreFocus = false) => {
    setIsExportMenuOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        exportTriggerRef.current?.focus();
      });
    }
  }, []);

  const toggleExportMenu = useCallback(() => {
    setOpenRowMenuFolderId(null);
    if (isExportMenuOpen) {
      setIsExportMenuOpen(false);
      return;
    }
    const pos = computeExportMenuPosition();
    if (pos) {
      setExportFeedback((prev) => (prev === 'error' ? 'idle' : prev));
      setExportMenuPos(pos);
      setIsExportMenuOpen(true);
    }
  }, [isExportMenuOpen, computeExportMenuPosition]);

  const handleExportWorkspace = useCallback(
    async (kind: 'bookmarks' | 'json') => {
      if (!hasExportableData) return;
      let ok = false;
      try {
        const {
          buildExportFilename,
          serializeWorkspaceToBookmarksHtml,
          serializeWorkspaceToJson,
          triggerBrowserDownload,
        } = await import('@/lib/workspace-export');
        const content =
          kind === 'bookmarks'
            ? serializeWorkspaceToBookmarksHtml(folders, links)
            : serializeWorkspaceToJson(folders, links);
        const filename = buildExportFilename(kind);
        const mimeType =
          kind === 'bookmarks'
            ? 'text/html;charset=utf-8'
            : 'application/json;charset=utf-8';
        ok = triggerBrowserDownload(content, filename, mimeType);
      } catch {
        ok = false;
      }
      if (exportFeedbackTimerRef.current !== null) {
        window.clearTimeout(exportFeedbackTimerRef.current);
      }
      if (ok) {
        setExportFeedback('success');
        closeExportMenu(true);
        exportFeedbackTimerRef.current = window.setTimeout(() => {
          setExportFeedback('idle');
        }, 2200);
      } else {
        setExportFeedback('error');
        useLinkStore.setState({ errorMessage: t.exportWorkspace.exportFailed });
      }
    },
    [hasExportableData, folders, links, t.exportWorkspace.exportFailed, closeExportMenu]
  );

  useEffect(() => {
    return () => {
      if (exportFeedbackTimerRef.current !== null) {
        window.clearTimeout(exportFeedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isExportMenuOpen) return;

    const frame = requestAnimationFrame(() => {
      const firstEnabled = exportMenuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)'
      );
      if (firstEnabled) {
        firstEnabled.focus();
      } else {
        exportMenuRef.current?.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        closeExportMenu(false);
        return;
      }
      if (document.querySelector('[role="dialog"]:not(#sidebar-drawer)')) return;
      const activeEl = document.activeElement;
      const isFocusInside =
        activeEl instanceof Node &&
        (Boolean(exportMenuRef.current?.contains(activeEl)) ||
          Boolean(exportTriggerRef.current?.contains(activeEl)));
      if (!isFocusInside) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        closeExportMenu(true);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = Array.from(
          exportMenuRef.current?.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:not(:disabled)'
          ) ?? []
        );
        if (items.length === 0) return;
        e.preventDefault();
        const activeIdx = items.findIndex((el) => el === document.activeElement);
        const nextIdx =
          e.key === 'ArrowDown'
            ? (activeIdx + 1 + items.length) % items.length
            : (activeIdx - 1 + items.length) % items.length;
        items[nextIdx]?.focus();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (exportMenuRef.current?.contains(target) ||
          exportTriggerRef.current?.contains(target))
      ) {
        return;
      }
      closeExportMenu(false);
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (exportMenuRef.current?.contains(target) ||
          exportTriggerRef.current?.contains(target))
      ) {
        return;
      }
      closeExportMenu(false);
    };

    const handleViewportChange = (e: Event) => {
      if (e.type === 'scroll') {
        if (
          !(e.target instanceof Node) ||
          exportMenuRef.current?.contains(e.target) ||
          !exportTriggerRef.current ||
          !e.target.contains(exportTriggerRef.current)
        ) {
          return;
        }
      }
      closeExportMenu(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [isExportMenuOpen, closeExportMenu]);

  useEffect(() => {
    setIsExportMenuOpen(false);
    setOpenRowMenuFolderId(null);
  }, [isCollapsed, isMobileDrawerOpen]);

  const rowMenuFolder = openRowMenuFolderId
    ? folders.find((f) => f.id === openRowMenuFolderId) ?? null
    : null;
  const rowMenuCanAddSubgroup = rowMenuFolder
    ? canSetFolderParent(folders, null, rowMenuFolder.id, MAX_FOLDER_DEPTH)
    : false;
  const isRowMenuOpenAny = Boolean(rowMenuFolder);
  const rowMenuPresence = useAnimatedPresence(isRowMenuOpenAny, 140);
  const exportMenuPresence = useAnimatedPresence(isExportMenuOpen, 140);
  const displayedRowMenuFolder =
    rowMenuFolder ?? rowMenuSnapshot?.folder ?? null;
  const displayedRowMenuCanAddSubgroup = rowMenuFolder
    ? rowMenuCanAddSubgroup
    : rowMenuSnapshot?.canAddSubgroup ?? false;

  useEffect(() => {
    if (openRowMenuFolderId && !rowMenuFolder) {
      setOpenRowMenuFolderId(null);
    }
  }, [openRowMenuFolderId, rowMenuFolder]);

  useEffect(() => {
    if (!isRowMenuOpenAny) return;

    const frame = requestAnimationFrame(() => {
      const firstEnabled = rowMenuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)'
      );
      if (firstEnabled) {
        firstEnabled.focus();
      } else {
        rowMenuRef.current?.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        closeRowMenu(false);
        return;
      }
      if (document.querySelector('[role="dialog"]:not(#sidebar-drawer)')) return;
      const activeEl = document.activeElement;
      const isFocusInside =
        activeEl instanceof Node &&
        (Boolean(rowMenuRef.current?.contains(activeEl)) ||
          Boolean(rowMenuTriggerElRef.current?.contains(activeEl)));
      if (!isFocusInside) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        closeRowMenu(true);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        closeRowMenu(true);
        return;
      }
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'Home' ||
        e.key === 'End'
      ) {
        const items = Array.from(
          rowMenuRef.current?.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:not(:disabled)'
          ) ?? []
        );
        if (items.length === 0) return;
        e.preventDefault();
        if (e.key === 'Home') {
          items[0]?.focus();
          return;
        }
        if (e.key === 'End') {
          items[items.length - 1]?.focus();
          return;
        }
        const activeIdx = items.findIndex((el) => el === document.activeElement);
        const nextIdx =
          e.key === 'ArrowDown'
            ? (activeIdx + 1 + items.length) % items.length
            : (activeIdx - 1 + items.length) % items.length;
        items[nextIdx]?.focus();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (rowMenuRef.current?.contains(target) ||
          rowMenuTriggerElRef.current?.contains(target))
      ) {
        return;
      }
      closeRowMenu(false);
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (rowMenuRef.current?.contains(target) ||
          rowMenuTriggerElRef.current?.contains(target))
      ) {
        return;
      }
      closeRowMenu(false);
    };

    const handleViewportChange = (e: Event) => {
      if (e.type === 'scroll') {
        if (
          !(e.target instanceof Node) ||
          rowMenuRef.current?.contains(e.target) ||
          !rowMenuTriggerElRef.current ||
          !e.target.contains(rowMenuTriggerElRef.current)
        ) {
          return;
        }
      }
      closeRowMenu(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [isRowMenuOpenAny, closeRowMenu]);

  const folderPendingDelete =
    folders.find((f) => f.id === confirmDeleteFolderId) ?? null;
  const pendingDeleteFolderIds = folderPendingDelete
    ? getDescendantFolderIds(folders, folderPendingDelete.id)
    : null;
  const pendingDeleteSubgroupCount = pendingDeleteFolderIds
    ? Math.max(0, pendingDeleteFolderIds.size - 1)
    : 0;
  const pendingDeleteTabCount = pendingDeleteFolderIds
    ? links.filter((l) => l.folder_id && pendingDeleteFolderIds.has(l.folder_id))
        .length
    : 0;
  const isDeleteModalOpen = Boolean(folderPendingDelete);
  const deleteModalPresence = useAnimatedPresence(isDeleteModalOpen, 140);
  const displayedDeleteFolder =
    folderPendingDelete ?? deleteModalSnapshot?.folder ?? null;
  const displayedDeleteSubgroupCount = folderPendingDelete
    ? pendingDeleteSubgroupCount
    : deleteModalSnapshot?.subgroupCount ?? 0;
  const displayedDeleteTabCount = folderPendingDelete
    ? pendingDeleteTabCount
    : deleteModalSnapshot?.tabCount ?? 0;

  const {
    rootFolders,
    childrenByParentId,
    sortableIdsByParent,
    parentPathByFolderId,
    validParentOptions,
  } = useMemo(() => {
    const folderIds = new Set(folders.map((f) => f.id));
    const rawRoots: Folder[] = [];
    const rawChildMap = new Map<string, Folder[]>();

    for (const folder of folders) {
      if (
        folder.parent_id &&
        folder.parent_id !== folder.id &&
        folderIds.has(folder.parent_id)
      ) {
        const list = rawChildMap.get(folder.parent_id) ?? [];
        list.push(folder);
        rawChildMap.set(folder.parent_id, list);
      } else {
        rawRoots.push(folder);
      }
    }

    // Traverse with a visited set so cycles can neither recurse infinitely nor hide folders.
    const visited = new Set<string>();
    const safeRoots: Folder[] = [];
    const safeChildMap = new Map<string, Folder[]>();
    const parentPaths = new Map<string, string>();
    const parentOptions: { id: string; label: string }[] = [];

    const visitNode = (node: Folder, ancestorPath: string) => {
      visited.add(node.id);
      if (ancestorPath) {
        parentPaths.set(node.id, ancestorPath);
      }
      const fullPath = ancestorPath ? `${ancestorPath} / ${node.name}` : node.name;
      if (canSetFolderParent(folders, null, node.id, MAX_FOLDER_DEPTH)) {
        parentOptions.push({ id: node.id, label: fullPath });
      }
      const rawChildren = rawChildMap.get(node.id) ?? [];
      const safeChildren: Folder[] = [];
      for (const child of rawChildren) {
        if (visited.has(child.id)) continue;
        safeChildren.push(child);
        visitNode(child, fullPath);
      }
      if (safeChildren.length > 0) {
        safeChildMap.set(node.id, safeChildren);
      }
    };

    for (const root of rawRoots) {
      if (visited.has(root.id)) continue;
      safeRoots.push(root);
      visitNode(root, '');
    }
    for (const folder of folders) {
      if (visited.has(folder.id)) continue;
      safeRoots.push(folder);
      visitNode(folder, '');
    }

    const sortableIds = new Map<string, string[]>();
    sortableIds.set(
      '__root__',
      safeRoots.map((f) => `sidebar-folder:${f.id}`)
    );
    for (const [parentId, kids] of safeChildMap.entries()) {
      sortableIds.set(
        parentId,
        kids.map((f) => `sidebar-folder:${f.id}`)
      );
    }

    return {
      rootFolders: safeRoots,
      childrenByParentId: safeChildMap,
      sortableIdsByParent: sortableIds,
      parentPathByFolderId: parentPaths,
      validParentOptions: parentOptions,
    };
  }, [folders]);

  const countsByFolderId = useMemo(() => {
    const direct = new Map<string, number>();
    for (const link of links) {
      if (link.folder_id) {
        direct.set(link.folder_id, (direct.get(link.folder_id) ?? 0) + 1);
      }
    }
    const totals = new Map<string, number>();
    for (const folder of folders) {
      const hasChildren = (childrenByParentId.get(folder.id)?.length ?? 0) > 0;
      if (!hasChildren) {
        totals.set(folder.id, direct.get(folder.id) ?? 0);
      } else {
        let sum = 0;
        for (const id of getDescendantFolderIds(folders, folder.id)) {
          sum += direct.get(id) ?? 0;
        }
        totals.set(folder.id, sum);
      }
    }
    return totals;
  }, [folders, links, childrenByParentId]);

  useEffect(() => {
    if (!isDeleteModalOpen) return;
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, [isDeleteModalOpen]);

  useEffect(() => {
    if (!isMobileDrawerOpen) return;
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, [isMobileDrawerOpen]);

  useEffect(() => {
    if (confirmDeleteFolderId && !folderPendingDelete) {
      setConfirmDeleteFolderId(null);
    }
  }, [confirmDeleteFolderId, folderPendingDelete]);

  useEffect(() => {
    if (!isDeleteModalOpen) return;
    const frame = requestAnimationFrame(() => {
      deleteCancelBtnRef.current?.focus();
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDeleteModal(true);
        return;
      }
      if (e.key !== 'Tab' || !deleteModalRef.current) return;
      const focusables = Array.from(
        deleteModalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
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
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDeleteModalOpen, closeDeleteModal]);

  useEffect(() => {
    if (!isMobileDrawerOpen) return;
    const handleDrawerKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (
        isDeleteModalOpen ||
        isExportMenuOpen ||
        isRowMenuOpenAny ||
        document.querySelector('[role="dialog"]:not(#sidebar-drawer)')
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (editingFolderId) return;
        e.preventDefault();
        if (isAddingGroup) {
          setIsAddingGroup(false);
          setNewGroupParentId(null);
          setShowEmptyGroupNameError(false);
          requestAnimationFrame(() => {
            newGroupTriggerRef.current?.focus();
          });
          return;
        }
        closeSidebar(true);
        return;
      }

      if (e.key !== 'Tab' || !drawerContainerRef.current) return;
      const focusables = Array.from(
        drawerContainerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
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
    window.addEventListener('keydown', handleDrawerKeyDown);
    return () => window.removeEventListener('keydown', handleDrawerKeyDown);
  }, [
    isMobileDrawerOpen,
    isDeleteModalOpen,
    isExportMenuOpen,
    isRowMenuOpenAny,
    editingFolderId,
    isAddingGroup,
    closeSidebar,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    prevWindowWidthRef.current = window.innerWidth;
    // Close the mobile drawer only when crossing the md breakpoint so mobile keyboard resizes keep it open.
    const handleResize = () => {
      const nextWidth = window.innerWidth;
      const prevWidth = prevWindowWidthRef.current ?? nextWidth;
      prevWindowWidthRef.current = nextWidth;
      if (
        ((prevWidth < 768 && nextWidth >= 768) ||
          (prevWidth >= 768 && nextWidth < 768)) &&
        isMobileDrawerOpenRef.current
      ) {
        setIsMobileDrawerOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [setIsMobileDrawerOpen]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = sanitizeFolderNameInput(newGroupName, MAX_FOLDER_NAME_BYTES);
    if (!trimmed) {
      setShowEmptyGroupNameError(true);
      newGroupInputRef.current?.focus();
      return;
    }
    setShowEmptyGroupNameError(false);
    const parentIdToExpand = newGroupParentId;
    const created = await createFolder(trimmed, parentIdToExpand, newGroupColor);
    if (created) {
      if (parentIdToExpand) {
        const ancestorIds = getFolderAncestors(
          useLinkStore.getState().folders,
          parentIdToExpand
        ).map((a) => a.id);
        setCollapsedTreeIds((prev) => {
          const next = { ...prev, [parentIdToExpand]: false };
          for (const id of ancestorIds) {
            next[id] = false;
          }
          return next;
        });
      }
      setNewGroupName('');
      setNewGroupParentId(null);
      setShowEmptyGroupNameError(false);
      setIsAddingGroup(false);
      setActiveFolderId(created.id);
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setIsMobileDrawerOpen(false);
      } else {
        requestAnimationFrame(() => {
          const el = document.getElementById(`sidebar-folder-${created.id}`);
          el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
    }
  };

  const handleCommitEditing = useCallback(
    async (folderId: string) => {
      if (cancelledEditRef.current) {
        cancelledEditRef.current = false;
        return;
      }
      const trimmed = sanitizeFolderNameInput(
        editingNameRef.current,
        MAX_FOLDER_NAME_BYTES
      );
      const current = useLinkStore
        .getState()
        .folders.find((f) => f.id === folderId);
      setEditingFolderId(null);
      if (!trimmed || !current || trimmed === current.name) return;
      await updateFolder(folderId, { name: trimmed });
    },
    [updateFolder]
  );

  const handleStartEditing = useCallback(
    (folder: Folder) => {
      cancelledEditRef.current = false;
      editingNameRef.current = folder.name;
      setActiveFolderId(folder.id);
      setEditingFolderId(folder.id);
      setEditingName(folder.name);
      requestAnimationFrame(() => scrollToBoardColumn(folder.id));
    },
    [setActiveFolderId]
  );

  const handleChangeEditingName = useCallback((val: string) => {
    editingNameRef.current = val;
    setEditingName(val);
  }, []);

  const handleCancelEditing = useCallback((folder: Folder) => {
    cancelledEditRef.current = true;
    editingNameRef.current = folder.name;
    setEditingFolderId(null);
    setEditingName(folder.name);
  }, []);

  const handleToggleTreeExpand = useCallback((folderId: string) => {
    setCollapsedTreeIds((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  }, []);

  const handleStartAddSubfolder = useCallback((parentId: string) => {
    const latestFolders = useLinkStore.getState().folders;
    if (!canSetFolderParent(latestFolders, null, parentId, MAX_FOLDER_DEPTH)) {
      return;
    }
    setIsDesktopCollapsed(false);
    setCollapsedTreeIds((prev) => ({ ...prev, [parentId]: false }));
    setNewGroupParentId(parentId);
    setNewGroupColor(pickNextTabGroupColor(latestFolders.length));
    setShowEmptyGroupNameError(false);
    setIsAddingGroup(true);
  }, []);

  const createGroupsFromParsedDrop = useCallback(
    (parsed: ParsedTabGroupDrop) =>
      createFoldersFromParsedDrop({
        parsed,
        defaultGroupName: t.board.defaultNewGroupName,
        getFolderCount: () => useLinkStore.getState().folders.length,
        createFolderWithLinks,
        importWorkspaceBackup,
      }),
    [t.board.defaultNewGroupName, createFolderWithLinks, importWorkspaceBackup]
  );

  const createEmptyBookmarkGroupFromSidebar = useCallback(
    async (suggestedName?: string) => {
      const nextColor = pickNextTabGroupColor(
        useLinkStore.getState().folders.length
      );
      const created = await createFolder(
        (suggestedName && suggestedName.trim()) || t.board.defaultNewGroupName,
        null,
        nextColor
      );
      if (created) {
        useLinkStore.setState({
          activeFolderId: null,
          newlyCreatedGroupId: created.id,
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('tabflow:bookmark-folder-empty-drop', {
              detail: { folderId: created.id, folderName: created.name },
            })
          );
        }
      }
    },
    [createFolder, t.board.defaultNewGroupName]
  );

  const handleDropOnSidebarGroup = useCallback(
    async (e: React.DragEvent<HTMLElement>, targetFolderId: string) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverFolderId(null);

      const sourceFolderId = e.dataTransfer.getData(
        'application/x-tabflow-folder-id'
      );
      if (sourceFolderId) {
        const rect = e.currentTarget.getBoundingClientRect();
        const position: 'before' | 'after' =
          e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        const latestFolders = useLinkStore.getState().folders;
        const sourceFolder = latestFolders.find((f) => f.id === sourceFolderId);
        const targetFolder = latestFolders.find((f) => f.id === targetFolderId);
        if (
          sourceFolder &&
          targetFolder &&
          sourceFolder.id !== targetFolder.id
        ) {
          const targetParentId = targetFolder.parent_id ?? null;
          if ((sourceFolder.parent_id ?? null) !== targetParentId) {
            if (
              canSetFolderParent(
                latestFolders,
                sourceFolder.id,
                targetParentId,
                MAX_FOLDER_DEPTH
              )
            ) {
              await updateFolder(sourceFolder.id, {
                parent_id: targetParentId,
              });
              await reorderFolders(sourceFolder.id, targetFolder.id, position);
            }
          } else {
            await reorderFolders(sourceFolder.id, targetFolder.id, position);
          }
        }
        return;
      }

      const latestLinks = useLinkStore.getState().links;
      const matchedLink = findDraggedInternalLink(e.dataTransfer, latestLinks);

      if (matchedLink) {
        if (matchedLink.folder_id !== targetFolderId) {
          await reorderLink(matchedLink.id, targetFolderId, null, 'after');
        }
        return;
      }

      const parsed = await parseTabGroupFromDataTransferAsync(e.dataTransfer);
      if (parsed.tabs.length > 0 || parsed.backup) {
        if (
          parsed.backup ||
          parsed.isFolderPayload ||
          parsed.isGroupPayload ||
          (parsed.groups && parsed.groups.length > 1)
        ) {
          await createGroupsFromParsedDrop(parsed);
          return;
        }
        for (const tab of parsed.tabs) {
          await addLink({
            url: tab.url,
            title: tab.title,
            folder_id: targetFolderId,
            tags: ['saved-tab'],
            status: LinkStatus.UNREAD,
          });
        }
        return;
      }

      await createEmptyBookmarkGroupFromSidebar(parsed.groupName);
    },
    [
      addLink,
      createEmptyBookmarkGroupFromSidebar,
      createGroupsFromParsedDrop,
      reorderFolders,
      reorderLink,
      updateFolder,
    ]
  );

  const handleDropToCreateSidebarGroup = useCallback(
    async (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverFolderId(null);

      const latestState = useLinkStore.getState();
      const matchedLink = findDraggedInternalLink(
        e.dataTransfer,
        latestState.links
      );

      if (matchedLink) {
        await moveLinkToNewDefaultGroup({
          linkId: matchedLink.id,
          defaultGroupName: t.board.defaultNewGroupName,
          folderCount: latestState.folders.length,
          createFolder,
          reorderLink,
          onCreatedGroup: (groupId) =>
            useLinkStore.setState({
              activeFolderId: null,
              newlyCreatedGroupId: groupId,
            }),
        });
        return;
      }

      const parsed = await parseTabGroupFromDataTransferAsync(e.dataTransfer);
      if (parsed.tabs.length > 0 || parsed.backup) {
        await createGroupsFromParsedDrop(parsed);
        return;
      }

      await createEmptyBookmarkGroupFromSidebar(parsed.groupName);
    },
    [
      createEmptyBookmarkGroupFromSidebar,
      createFolder,
      createGroupsFromParsedDrop,
      reorderLink,
      t.board.defaultNewGroupName,
    ]
  );

  const handleFocusGroupOnBoard = useCallback(
    (folderId: string) => {
      setActiveFolderId(folderId);
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setIsMobileDrawerOpen(false);
      }
      requestAnimationFrame(() => scrollToBoardColumn(folderId));
    },
    [setActiveFolderId, setIsMobileDrawerOpen]
  );

  const handleNativeDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>, fId: string) => {
      e.preventDefault();
      setDragOverFolderId((prev) => (prev === fId ? prev : fId));
    },
    []
  );

  const handleNativeDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        setDragOverFolderId(null);
      }
    },
    []
  );

  const renderVisited = new Set<string>();
  const renderFolderNode = (
    folder: Folder,
    depth: number,
    isHiddenInCollapsedTree = false
  ): React.ReactNode => {
    if (renderVisited.has(folder.id)) return null;
    renderVisited.add(folder.id);

    const colorKey: TabGroupColor = folder.color ?? 'blue';
    const style = groupStyles[colorKey] ?? groupStyles.blue;
    const isSelected = activeFolderId === folder.id;
    const isNativeDropTarget = dragOverFolderId === folder.id;
    const isEditing = editingFolderId === folder.id;
    const children = childrenByParentId.get(folder.id) ?? [];
    const hasChildren = children.length > 0;
    const isTreeExpanded = !collapsedTreeIds[folder.id];
    const count = countsByFolderId.get(folder.id) ?? 0;
    const canAddSubgroup = depth + 1 < MAX_FOLDER_DEPTH;
    const parentPath = parentPathByFolderId.get(folder.id);
    const baseLabel = parentPath ? `${parentPath} / ${folder.name}` : folder.name;
    const collapsedTitle = hasChildren
      ? `${baseLabel} · ${t.sidebar.subgroupCountLabel(children.length)} (${t.sidebar.formatTabCount(count)})`
      : `${baseLabel} (${t.sidebar.formatTabCount(count)})`;
    const childSortableIds = sortableIdsByParent.get(folder.id) ?? [];
    const toggleTreeExpandAria = isTreeExpanded
      ? t.sidebar.collapseGroupAria(folder.name)
      : t.sidebar.expandGroupAria(folder.name);

    return (
      <div key={folder.id}>
        <SidebarFolderRow
          folder={folder}
          style={style}
          count={count}
          depth={depth}
          hasChildren={hasChildren}
          isTreeExpanded={isTreeExpanded}
          isHiddenInCollapsedTree={isHiddenInCollapsedTree}
          isCollapsed={isCollapsed}
          isSelected={isSelected}
          isNativeDropTarget={isNativeDropTarget}
          isEditing={isEditing}
          editingName={isEditing ? editingName : ''}
          isConfirmingDelete={confirmDeleteFolderId === folder.id}
          isRowMenuOpen={openRowMenuFolderId === folder.id}
          canAddSubgroup={canAddSubgroup}
          collapsedTitle={collapsedTitle}
          dragGroupTitle={t.board.dragGroupTitle}
          toggleTreeExpandAria={toggleTreeExpandAria}
          editGroupNameAria={t.sidebar.editGroupNameAria(folder.name)}
          editGroupNameTitle={t.sidebar.editGroupNameTitle}
          groupActionsAria={t.board.groupActionsAria(folder.name)}
          deleteGroupAria={t.sidebar.deleteGroupAria(folder.name)}
          deleteGroupTitle={t.sidebar.deleteGroupTitle}
          addSubfolderAria={t.sidebar.addSubfolderAria(folder.name)}
          addSubfolderTitle={t.sidebar.addSubfolderTitle}
          maxDepthReachedTitle={t.sidebar.maxDepthReached}
          onToggleTreeExpand={handleToggleTreeExpand}
          onToggleRowMenu={handleToggleRowMenu}
          onStartAddSubfolder={handleStartAddSubfolder}
          onFocusGroupOnBoard={handleFocusGroupOnBoard}
          onStartEditing={handleStartEditing}
          onChangeEditingName={handleChangeEditingName}
          onCommitEditing={handleCommitEditing}
          onCancelEditing={handleCancelEditing}
          onRequestDelete={requestDeleteFolder}
          onNativeDragOver={handleNativeDragOver}
          onNativeDragLeave={handleNativeDragLeave}
          onNativeDrop={handleDropOnSidebarGroup}
        />

        {isCollapsed && hasChildren && (
          <div
            data-testid={`sidebar-collapsed-subfolders-${folder.id}`}
            className="space-y-0.5 mt-0.5"
          >
            {children.map((child) => renderFolderNode(child, depth + 1, false))}
          </div>
        )}

        {!isCollapsed && hasChildren && (
          <SidebarSubtreeReveal isOpen={isTreeExpanded}>
            <SortableContext
              items={childSortableIds}
              strategy={verticalListSortingStrategy}
            >
              <div
                data-testid={`sidebar-subfolder-tree-${folder.id}`}
                className="ml-3 mt-0.5 pl-2 border-l border-[var(--tf-border)] space-y-0.5"
              >
                {children.map((child) =>
                  renderFolderNode(
                    child,
                    depth + 1,
                    isHiddenInCollapsedTree || !isTreeExpanded
                  )
                )}
              </div>
            </SortableContext>
          </SidebarSubtreeReveal>
        )}
      </div>
    );
  };

  const isDropNewGroupActive =
    dragOverFolderId === '__sidebar_new_group__' ||
    isDndOverSidebarNew ||
    isOverNewGroupZone;

  const rootSortableIds = sortableIdsByParent.get('__root__') ?? [];

  const sidebarInner = (
    <>
      <div
        className={`flex-1 min-h-0 flex flex-col ${
          isCollapsed ? 'p-1.5 space-y-2' : 'p-2.5 space-y-2'
        }`}
      >
        <div className="flex-1 min-h-0 flex flex-col space-y-1.5">
          {isCollapsed ? (
            <div className="flex flex-col items-center gap-1.5 pb-1.5 border-b border-[var(--tf-border)] shrink-0">
              <button
                ref={desktopExpandBtnRef}
                type="button"
                onClick={handleExpandDesktopSidebar}
                aria-expanded={false}
                aria-controls="sidebar-drawer"
                aria-label={t.sidebar.expandSidebar}
                title={t.sidebar.expandSidebar}
                className="w-[var(--tf-ctl-lg)] h-[var(--tf-ctl-lg)] touch:w-11 touch:h-11 touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-md)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press"
              >
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDesktopCollapsed(false);
                  setNewGroupParentId(null);
                  setShowEmptyGroupNameError(false);
                  setIsAddingGroup(true);
                }}
                aria-label={t.sidebar.newGroup}
                title={t.sidebar.newGroup}
                className="w-[var(--tf-ctl-lg)] h-[var(--tf-ctl-lg)] touch:w-11 touch:h-11 touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-md)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press"
              >
                <FolderPlus className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="pb-1.5 flex items-center justify-between gap-1 shrink-0 border-b border-[var(--tf-border)]">
              <button
                ref={newGroupTriggerRef}
                type="button"
                onClick={() => {
                  setNewGroupParentId(null);
                  setShowEmptyGroupNameError(false);
                  setIsAddingGroup((prev) => !prev);
                }}
                aria-expanded={isAddingGroup}
                className="inline-flex items-center justify-start gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t.sidebar.newGroup}</span>
              </button>
              <button
                ref={drawerCollapseBtnRef}
                type="button"
                onClick={() => closeSidebar(true)}
                aria-expanded={true}
                aria-controls="sidebar-drawer"
                aria-label={t.sidebar.collapseSidebar}
                title={t.sidebar.collapseSidebar}
                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-md)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
              >
                <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {showMobileDrawerPortal && errorMessage && (
            <div
              role="alert"
              data-testid="sidebar-drawer-error"
              className="px-2.5 py-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-text)] flex items-center justify-between gap-2 tf-text-sm shrink-0"
            >
              <span className="min-w-0 font-medium break-words">
                {errorMessage}
              </span>
              <button
                type="button"
                onClick={clearError}
                aria-label={t.board.dismissErrorAria}
                className="min-w-[44px] min-h-[44px] -my-1.5 -mr-1.5 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] transition-colors duration-150 tf-press shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {!isCollapsed && isAddingGroup && (
            <form
              noValidate
              onSubmit={handleCreateGroup}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsAddingGroup(false);
                  setNewGroupParentId(null);
                  setShowEmptyGroupNameError(false);
                  requestAnimationFrame(() => {
                    newGroupTriggerRef.current?.focus();
                  });
                }
              }}
              className="px-1 py-2.5 border-b border-[var(--tf-border)] space-y-2.5 shrink-0"
            >
              <div className="flex items-center justify-between gap-1">
                <label
                  htmlFor="sidebar-group-name"
                  className="tf-text-sm font-medium text-[var(--tf-text)]"
                >
                  {t.sidebar.groupNameLabel}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingGroup(false);
                    setNewGroupParentId(null);
                    setShowEmptyGroupNameError(false);
                    requestAnimationFrame(() => {
                      newGroupTriggerRef.current?.focus();
                    });
                  }}
                  aria-label={t.sidebar.cancelNewGroup}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <input
                ref={newGroupInputRef}
                id="sidebar-group-name"
                type="text"
                autoFocus
                maxLength={MAX_FOLDER_NAME_BYTES}
                value={newGroupName}
                onChange={(e) => {
                  setNewGroupName(e.target.value);
                  if (showEmptyGroupNameError) {
                    setShowEmptyGroupNameError(false);
                  }
                }}
                placeholder={t.sidebar.groupNamePlaceholder}
                aria-required="true"
                aria-invalid={showEmptyGroupNameError}
                aria-describedby={
                  showEmptyGroupNameError ? 'sidebar-group-name-error' : undefined
                }
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150"
              />
              {showEmptyGroupNameError && (
                <p
                  id="sidebar-group-name-error"
                  role="alert"
                  data-testid="sidebar-new-group-error"
                  className="px-2.5 py-1.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm"
                >
                  {t.storeErrors.emptyGroupName}
                </p>
              )}
              {validParentOptions.length > 0 && (
                <div className="space-y-1">
                  <label
                    htmlFor="sidebar-parent-folder"
                    className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                  >
                    {t.sidebar.parentGroupLabel}
                  </label>
                  <select
                    id="sidebar-parent-folder"
                    value={newGroupParentId ?? ''}
                    onChange={(e) =>
                      setNewGroupParentId(e.target.value || null)
                    }
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] focus:border-[var(--tf-accent)] transition-colors duration-150"
                  >
                    <option value="">{t.sidebar.topLevelGroupOption}</option>
                    {validParentOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <ColorSwatchPicker
                selectedColor={newGroupColor}
                onSelect={setNewGroupColor}
                getColorLabel={(color) => t.board.colors[color]}
                groupAriaLabel={t.chromeImport.colorLabel}
                ringOffsetClass="ring-offset-[var(--tf-surface)]"
                columnsClass="grid-cols-6 gap-0.5 md:gap-1 touch:gap-0"
              />
              <button
                type="submit"
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] py-2 px-3 tf-text-sm font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] rounded-[var(--tf-radius-md)] hover:opacity-90 transition-opacity duration-150 tf-press whitespace-nowrap"
              >
                {t.sidebar.addTabGroup}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={() => {
              setActiveFolderId(null);
              if (typeof window !== 'undefined' && window.innerWidth < 768) {
                setIsMobileDrawerOpen(false);
              }
            }}
            title={t.sidebar.allSavedTabs}
            aria-label={isCollapsed ? t.sidebar.allSavedTabs : undefined}
            aria-current={activeFolderId === null ? 'page' : undefined}
            className={`w-full shrink-0 flex items-center ${
              isCollapsed
                ? 'justify-center h-[var(--tf-ctl-lg)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 border'
                : 'justify-between min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-2 md:py-1.5 touch:py-2 border-l-2'
            } rounded-[var(--tf-radius-md)] tf-text-sm transition-colors duration-150 tf-press ${
              activeFolderId === null
                ? isCollapsed
                  ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)] border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]/60 font-semibold'
                  : 'bg-[var(--tf-elevated)] text-[var(--tf-text)] border-l-[var(--tf-accent)] font-semibold'
                : isCollapsed
                ? 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] border-transparent font-medium'
                : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] border-l-transparent font-medium'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <FolderIcon
                className={`w-4 h-4 shrink-0 ${
                  activeFolderId === null
                    ? 'text-[var(--tf-text)]'
                    : 'text-[var(--tf-text-secondary)]'
                }`}
                aria-hidden="true"
              />
              {!isCollapsed && (
                <span className="truncate">{t.sidebar.allSavedTabs}</span>
              )}
            </span>
            {!isCollapsed && (
              <span className="tf-text-sm tf-tabular font-normal text-[var(--tf-text-muted)] ml-2">
                {isLoading && links.length === 0 ? (
                  <span
                    aria-hidden="true"
                    className="inline-block w-5 h-3.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)] align-middle animate-pulse"
                  />
                ) : (
                  links.length
                )}
              </span>
            )}
          </button>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pt-0.5 pr-0.5">
            {isLoading && rootFolders.length === 0 ? (
              <div
                role="status"
                aria-busy="true"
                aria-label={t.auth.loading}
                data-testid="sidebar-loading-skeleton"
                className="space-y-0.5"
              >
                <span className="sr-only">{t.auth.loading}</span>
                {isCollapsed
                  ? [0, 1, 2, 3].map((i) => (
                      <div
                        key={i}
                        aria-hidden="true"
                        className="w-full h-[var(--tf-ctl-lg)] touch:min-h-[44px] touch:h-11 flex items-center justify-center rounded-[var(--tf-radius-md)] animate-pulse"
                      >
                        <span className="w-3 h-3 rounded-full bg-[var(--tf-border)]" />
                      </div>
                    ))
                  : [0, 1, 2, 3].map((i) => (
                      <div
                        key={i}
                        aria-hidden="true"
                        className="flex items-center justify-between pl-2 pr-2 py-0.5 md:py-1 touch:py-0.5 min-h-[48px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[48px] rounded-[var(--tf-radius-md)] border-l-[3px] border-l-transparent animate-pulse"
                      >
                        <span className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-[var(--tf-border)] shrink-0" />
                          <span
                            className={`h-3.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)] ${
                              i === 0
                                ? 'w-28'
                                : i === 1
                                ? 'w-20'
                                : i === 2
                                ? 'w-32'
                                : 'w-24'
                            }`}
                          />
                        </span>
                        <span className="w-4 h-3.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-border)] shrink-0 ml-2" />
                      </div>
                    ))}
              </div>
            ) : (
              <>
                <SortableContext
                  items={rootSortableIds}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="space-y-0.5">
                    {rootFolders.map((folder) => renderFolderNode(folder, 0))}
                  </div>
                </SortableContext>

                <button
                  ref={setSidebarNewGroupNodeRef}
                  type="button"
                  data-testid="sidebar-drop-new-group"
                  title={t.sidebar.dropNewGroupCollapsedTitle}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverFolderId !== '__sidebar_new_group__') {
                      setDragOverFolderId('__sidebar_new_group__');
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      if (dragOverFolderId === '__sidebar_new_group__') {
                        setDragOverFolderId(null);
                      }
                    }
                  }}
                  onDrop={handleDropToCreateSidebarGroup}
                  onClick={() => {
                    setIsDesktopCollapsed(false);
                    setNewGroupParentId(null);
                    setShowEmptyGroupNameError(false);
                    setIsAddingGroup(true);
                  }}
                  className={`w-full rounded-[var(--tf-radius-md)] border border-dashed transition-colors duration-150 tf-press ${
                    isCollapsed
                      ? 'h-[var(--tf-ctl-lg)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 flex items-center justify-center'
                      : 'min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-2 flex items-start gap-2 text-left tf-text-sm font-medium leading-snug'
                  } ${
                    isDropNewGroupActive
                      ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)] ring-1 ring-[var(--tf-accent)]'
                      : 'border-[var(--tf-border-control)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-card-hover)]'
                  }`}
                >
                  <FolderPlus
                    className={`w-4 h-4 shrink-0 ${
                      isDropNewGroupActive
                        ? 'text-[var(--tf-accent)]'
                        : 'text-[var(--tf-text-secondary)]'
                    } ${isCollapsed ? '' : 'mt-0.5'}`}
                    aria-hidden="true"
                  />
                  <span
                    className={
                      isCollapsed
                        ? 'sr-only'
                        : 'whitespace-normal text-left leading-snug'
                    }
                  >
                    {isDropNewGroupActive
                      ? t.sidebar.dropNewGroupActive
                      : t.sidebar.dropNewGroupLabel}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="shrink-0 border-t border-[var(--tf-border)] p-2">
        <button
          ref={exportTriggerRef}
          type="button"
          data-testid="export-workspace-trigger"
          aria-haspopup="menu"
          aria-expanded={isExportMenuOpen}
          title={t.exportWorkspace.triggerTitle}
          onClick={toggleExportMenu}
          className={`w-full flex items-center ${
            isCollapsed
              ? 'justify-center h-[var(--tf-ctl-lg)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11'
              : 'justify-between gap-2 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-2 md:py-1.5 touch:py-2'
          } rounded-[var(--tf-radius-md)] tf-text-sm font-medium border transition-colors duration-150 tf-press ${
            isExportMenuOpen
              ? 'border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)]'
              : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)]'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            {exportFeedback === 'success' ? (
              <Check
                className="w-4 h-4 shrink-0 text-[var(--tf-success)]"
                aria-hidden="true"
              />
            ) : (
              <Download
                className="w-4 h-4 shrink-0 text-[var(--tf-text-secondary)]"
                aria-hidden="true"
              />
            )}
            <span className={isCollapsed ? 'sr-only' : 'truncate'}>
              {exportFeedback === 'success'
                ? t.exportWorkspace.exportedSuccess
                : t.exportWorkspace.triggerBtn}
            </span>
          </span>
        </button>
        {exportFeedback === 'success' && (
          <span role="status" className="sr-only">
            {t.exportWorkspace.exportedSuccess}
          </span>
        )}
      </div>
    </>
  );

  return (
    <div className="md:relative h-full shrink-0 w-0 md:w-auto">
      {!isMobileDrawerOpen && folders.length === 0 && (
        <button
          ref={activeMobileDrawerTriggerRef}
          type="button"
          data-testid="mobile-sidebar-trigger"
          aria-expanded={false}
          aria-controls="sidebar-drawer"
          title={t.sidebar.expandSidebar}
          onClick={openMobileDrawer}
          className="md:hidden absolute left-3 z-20 bottom-[calc(env(safe-area-inset-bottom)+1rem)] inline-flex items-center gap-2 min-h-[44px] min-w-[44px] px-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium tf-popover tf-press transition-colors duration-150"
        >
          <PanelLeftOpen
            className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
            aria-hidden="true"
          />
          <span>{t.commandPalette.sectionGroups}</span>
        </button>
      )}

      {showMobileDrawerPortal && typeof document !== 'undefined' ? (
        createPortal(
          <>
            <div
              aria-hidden="true"
              data-testid="sidebar-drawer-backdrop"
              data-open={isDrawerVisualOpen ? 'true' : 'false'}
              onClick={() => {
                if (isMobileDrawerOpen) {
                  closeSidebar(true);
                }
              }}
              className="md:hidden fixed inset-0 z-30 bg-[var(--tf-scrim)] tf-backdrop ui-ease"
            />
            <div
              ref={drawerContainerRef}
              id="sidebar-drawer"
              role={isMobileDrawerOpen ? 'dialog' : undefined}
              aria-modal={isMobileDrawerOpen ? true : undefined}
              aria-label={t.sidebar.ariaLabel}
              aria-hidden={!isMobileDrawerOpen || undefined}
              inert={!isMobileDrawerOpen}
              data-open={isDrawerVisualOpen ? 'true' : 'false'}
              onTransitionEnd={(e) => {
                if (
                  !isMobileDrawerOpen &&
                  e.target === e.currentTarget &&
                  e.propertyName === 'transform'
                ) {
                  clearDrawerCloseTimer();
                  setIsDrawerMounted(false);
                }
              }}
              className="md:hidden flex fixed inset-y-0 left-0 z-40 tf-modal-sheet tf-drawer-panel ui-ease w-[min(336px,88vw)] h-full shrink-0 border-r border-[var(--tf-border)] bg-[var(--tf-surface)] flex-col justify-between select-none overflow-hidden"
            >
              {sidebarInner}
            </div>
          </>,
          document.body
        )
      ) : (
        <div
          className="tf-sidebar-shell ui-ease"
          data-collapsed={isDesktopCollapsed ? 'true' : 'false'}
        >
          <aside
            id="sidebar-drawer"
            aria-label={t.sidebar.ariaLabel}
            className="flex w-full h-full min-w-0 min-h-0 border-r border-[var(--tf-border)] bg-[var(--tf-surface)] flex-col justify-between select-none transition-colors duration-200 overflow-hidden"
          >
            {sidebarInner}
          </aside>
        </div>
      )}

      {deleteModalPresence.shouldRender &&
        displayedDeleteFolder &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role={deleteModalPresence.isClosing ? undefined : 'dialog'}
            aria-modal={deleteModalPresence.isClosing ? undefined : true}
            aria-labelledby={
              deleteModalPresence.isClosing
                ? undefined
                : 'confirm-delete-group-title'
            }
            aria-hidden={deleteModalPresence.isClosing || undefined}
            inert={deleteModalPresence.isClosing}
            data-state={deleteModalPresence.dataState}
            onClick={(e) => {
              if (deleteModalPresence.isClosing) return;
              if (e.target === e.currentTarget) {
                closeDeleteModal(true);
              }
            }}
            className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
              deleteModalPresence.isClosing ? 'tf-fade-out' : 'tf-fade-in'
            }`}
          >
            <div
              ref={deleteModalRef}
              data-state={deleteModalPresence.dataState}
              onAnimationEnd={deleteModalPresence.handleAnimationEnd}
              className={`w-full max-w-sm rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
                deleteModalPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
              }`}
            >
              <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
                <h2
                  id="confirm-delete-group-title"
                  className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
                >
                  <AlertTriangle
                    className="w-4 h-4 text-[var(--tf-danger)] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{t.sidebar.confirmDeleteTitle}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => closeDeleteModal(true)}
                  aria-label={t.sidebar.closeConfirmAria}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="p-5 space-y-3.5">
                <p className="tf-text-body text-[var(--tf-text-secondary)]">
                  {t.sidebar.confirmDeletePromptPrefix}{' '}
                  <span className="font-semibold text-[var(--tf-text)]">
                    “{displayedDeleteFolder.name}”
                  </span>
                  ?
                </p>

                <div className="flex items-center justify-between py-2.5 border-y border-[var(--tf-border)] gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        (
                          groupStyles[displayedDeleteFolder.color ?? 'blue'] ??
                          groupStyles.blue
                        ).dot
                      }`}
                    />
                    <span className="tf-text-sm font-medium text-[var(--tf-text)] truncate">
                      {displayedDeleteFolder.name}
                    </span>
                  </span>
                  <span className="tf-text-sm tf-tabular text-[var(--tf-text-muted)] shrink-0">
                    {displayedDeleteSubgroupCount > 0
                      ? `${t.sidebar.subgroupCountLabel(displayedDeleteSubgroupCount)} · ${t.sidebar.formatTabCount(displayedDeleteTabCount)}`
                      : t.sidebar.formatTabCount(displayedDeleteTabCount)}
                  </span>
                </div>

                {displayedDeleteSubgroupCount > 0 ? (
                  <p className="tf-text-sm text-[var(--tf-danger)]">
                    {t.sidebar.deleteSubgroupsWarning(
                      displayedDeleteSubgroupCount,
                      displayedDeleteTabCount
                    )}
                  </p>
                ) : displayedDeleteTabCount > 0 ? (
                  <p className="tf-text-sm text-[var(--tf-danger)]">
                    {t.sidebar.confirmDeleteWarning(displayedDeleteTabCount)}
                  </p>
                ) : null}

                <div className="pt-1 flex items-center justify-end gap-2">
                  <button
                    ref={deleteCancelBtnRef}
                    type="button"
                    onClick={() => closeDeleteModal(true)}
                    className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
                  >
                    {t.sidebar.cancel}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (deleteModalPresence.isClosing) return;
                      const targetId = displayedDeleteFolder.id;
                      closeDeleteModal(false);
                      await deleteFolder(targetId);
                      requestAnimationFrame(() => {
                        if (newGroupTriggerRef.current?.isConnected) {
                          newGroupTriggerRef.current.focus();
                        }
                      });
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] hover:opacity-90 text-[var(--tf-danger-fg)] transition-opacity duration-150 tf-press"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{t.sidebar.confirmDeleteBtn}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {rowMenuPresence.shouldRender &&
        displayedRowMenuFolder &&
        rowMenuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={rowMenuRef}
            role="menu"
            tabIndex={-1}
            aria-label={t.board.groupActionsAria(displayedRowMenuFolder.name)}
            aria-hidden={rowMenuPresence.isClosing || undefined}
            inert={rowMenuPresence.isClosing}
            data-state={rowMenuPresence.dataState}
            data-testid={`sidebar-folder-menu-${displayedRowMenuFolder.id}`}
            onAnimationEnd={rowMenuPresence.handleAnimationEnd}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              left: `${rowMenuPos.left}px`,
              ...(rowMenuPos.placeAbove
                ? { bottom: `${rowMenuPos.bottom}px` }
                : { top: `${rowMenuPos.top}px` }),
              maxHeight: `${rowMenuPos.maxHeight}px`,
            }}
            className={`z-50 overflow-y-auto min-w-[196px] max-w-[calc(100vw-1rem)] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover flex flex-col gap-0.5 ${
              rowMenuPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            } ${
              rowMenuPos.placeAbove ? 'origin-bottom-right' : 'origin-top-right'
            }`}
          >
            {editingFolderId !== displayedRowMenuFolder.id && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (rowMenuPresence.isClosing) return;
                  closeRowMenu(false);
                  handleStartEditing(displayedRowMenuFolder);
                }}
                className="w-full min-h-[44px] flex items-center gap-2 px-2.5 py-2 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
              >
                <Pencil className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t.sidebar.renameGroupBtn}</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={!displayedRowMenuCanAddSubgroup}
              title={
                displayedRowMenuCanAddSubgroup
                  ? t.sidebar.addSubfolderTitle
                  : t.sidebar.maxDepthReached
              }
              onClick={() => {
                if (rowMenuPresence.isClosing || !displayedRowMenuCanAddSubgroup) {
                  return;
                }
                closeRowMenu(false);
                handleStartAddSubfolder(displayedRowMenuFolder.id);
              }}
              className="w-full min-h-[44px] flex items-center gap-2 px-2.5 py-2 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-45 rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
            >
              <FolderPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.sidebar.addSubfolderTitle}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                if (rowMenuPresence.isClosing) return;
                // Restore focus to the row trigger before opening delete modal so cancel returns focus cleanly.
                rowMenuTriggerElRef.current?.focus();
                closeRowMenu(false);
                requestDeleteFolder(displayedRowMenuFolder.id);
              }}
              className="w-full min-h-[44px] flex items-center gap-2 px-2.5 py-2 text-left tf-text-sm font-medium text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
            >
              <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.sidebar.deleteGroupTitle}</span>
            </button>
          </div>,
          document.body
        )}

      {exportMenuPresence.shouldRender &&
        exportMenuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={exportMenuRef}
            role="menu"
            tabIndex={-1}
            aria-label={t.exportWorkspace.menuAria}
            aria-hidden={exportMenuPresence.isClosing || undefined}
            inert={exportMenuPresence.isClosing}
            data-state={exportMenuPresence.dataState}
            data-testid="export-workspace-menu"
            onAnimationEnd={exportMenuPresence.handleAnimationEnd}
            style={{
              position: 'fixed',
              left: `${exportMenuPos.left}px`,
              bottom: `${exportMenuPos.bottom}px`,
              width: `${exportMenuPos.width}px`,
            }}
            className={`z-50 max-h-[calc(100dvh-16px)] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover p-1 space-y-0.5 origin-bottom ${
              exportMenuPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            }`}
          >
            <button
              type="button"
              role="menuitem"
              data-testid="export-bookmarks-html-btn"
              disabled={!hasExportableData}
              onClick={() => {
                if (exportMenuPresence.isClosing) return;
                void handleExportWorkspace('bookmarks');
              }}
              className="w-full min-h-[44px] md:min-h-0 touch:min-h-[44px] text-left flex items-start gap-2.5 px-2.5 py-2 rounded-[var(--tf-radius-md)] tf-text-sm transition-colors duration-150 enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-50 tf-press"
            >
              <FileCode2
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-[var(--tf-text)]">
                  {t.exportWorkspace.bookmarksHtmlLabel}
                </span>
                <span className="block tf-text-sm text-[var(--tf-text-muted)] mt-0.5">
                  {t.exportWorkspace.bookmarksHtmlDesc}
                </span>
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="export-json-backup-btn"
              disabled={!hasExportableData}
              onClick={() => {
                if (exportMenuPresence.isClosing) return;
                void handleExportWorkspace('json');
              }}
              className="w-full min-h-[44px] md:min-h-0 touch:min-h-[44px] text-left flex items-start gap-2.5 px-2.5 py-2 rounded-[var(--tf-radius-md)] tf-text-sm transition-colors duration-150 enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-50 tf-press"
            >
              <FileJson2
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-[var(--tf-text)]">
                  {t.exportWorkspace.jsonBackupLabel}
                </span>
                <span className="block tf-text-sm text-[var(--tf-text-muted)] mt-0.5">
                  {t.exportWorkspace.jsonBackupDesc}
                </span>
              </span>
            </button>

            {!hasExportableData && (
              <p
                data-testid="export-empty-hint"
                className="px-2.5 py-2 tf-text-sm text-[var(--tf-text-muted)] border-t border-[var(--tf-border)]"
              >
                {t.exportWorkspace.emptyHint}
              </p>
            )}

            {exportFeedback === 'error' && (
              <p
                role="alert"
                className="px-2.5 py-2 tf-text-sm text-[var(--tf-danger)] border-t border-[var(--tf-border)]"
              >
                {t.exportWorkspace.exportFailed}
              </p>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

