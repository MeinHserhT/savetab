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
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  CornerLeftUp,
  Download,
  FileCode2,
  FileJson2,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  Globe,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useWorkspaceDndActive } from '@/components/WorkspaceDndProvider';
import { ColorSwatchPicker } from '@/components/ColorSwatchPicker';
import { snapshotDataTransfer } from '@/components/kanban/board-drop-utils';
import {
  computePopoverPosition,
  type PopoverPosition,
} from '@/components/kanban/popover-utils';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import { SidebarFolderRow } from '@/components/sidebar/SidebarFolderRow';
import { DeleteGroupConfirmModal } from '@/components/sidebar/DeleteGroupConfirmModal';
import { Folder, LinkStatus, TabGroupColor } from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import {
  FolderTreeIndex,
  MAX_FOLDER_DEPTH,
  MAX_FOLDER_NAME_BYTES,
  buildFolderTreeIndex,
  canSetFolderParent,
  computeReparentTargets,
  getDescendantFolderIds,
  getFolderAncestors,
  sanitizeFolderNameInput,
  truncateUtf8,
} from '@/lib/kanban-rules';
import type { ParsedTabGroupDrop } from '@/lib/tab-group-drop';
import {
  pickNextTabGroupColor,
  scrollToBoardColumn,
} from '@/lib/tab-ui-helpers';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

const SIDEBAR_COLLAPSED_TREE_STORAGE_KEY = 'tabflow_sidebar_collapsed_tree_v1';
const SIDEBAR_NEW_GROUP_DROP_DATA = { type: 'new-group' } as const;
const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

interface ReparentTargetOption {
  folder: Folder;
  label: string;
}

function readPersistedCollapsedTreeIds(): Record<string, boolean> {
  const empty = Object.create(null) as Record<string, boolean>;
  if (typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSED_TREE_STORAGE_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    const result = Object.create(null) as Record<string, boolean>;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (
          typeof item === 'string' &&
          item.trim() &&
          !FORBIDDEN_RECORD_KEYS.has(item)
        ) {
          result[item] = true;
        }
      }
      return result;
    }
    if (parsed && typeof parsed === 'object') {
      for (const [key, val] of Object.entries(
        parsed as Record<string, unknown>
      )) {
        if (key.trim() && !FORBIDDEN_RECORD_KEYS.has(key) && val === true) {
          result[key] = true;
        }
      }
    }
    return result;
  } catch {
    return Object.create(null) as Record<string, boolean>;
  }
}

function writePersistedCollapsedTreeIds(map: Record<string, boolean>): void {
  if (typeof window === 'undefined') return;
  try {
    const compact = Object.create(null) as Record<string, true>;
    for (const [key, val] of Object.entries(map)) {
      if (key.trim() && !FORBIDDEN_RECORD_KEYS.has(key) && val === true) {
        compact[key] = true;
      }
    }
    if (Object.keys(compact).length === 0) {
      window.localStorage.removeItem(SIDEBAR_COLLAPSED_TREE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        SIDEBAR_COLLAPSED_TREE_STORAGE_KEY,
        JSON.stringify(compact)
      );
    }
  } catch {
    // Ignore private browsing or storage quota errors.
  }
}

function getFolderSiblingMoveFlags(
  tree: FolderTreeIndex,
  folder: Folder
): { canMoveUp: boolean; canMoveDown: boolean } {
  const siblings = tree.childrenByParent.get(folder.parent_id ?? null) ?? [];
  const idx = siblings.findIndex((f) => f.id === folder.id);
  if (idx === -1) return { canMoveUp: false, canMoveDown: false };
  return {
    canMoveUp: idx > 0,
    canMoveDown: idx < siblings.length - 1,
  };
}

function usePortalMenuDismiss(
  isOpen: boolean,
  menuRef: React.RefObject<HTMLDivElement | null>,
  triggerRef: React.RefObject<HTMLButtonElement | null>,
  onClose: (restoreFocus?: boolean) => void
) {
  useEffect(() => {
    if (!isOpen) return;

    const frame = requestAnimationFrame(() => {
      const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)'
      );
      if (firstEnabled) {
        firstEnabled.focus();
      } else {
        menuRef.current?.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        onClose(false);
        return;
      }
      if (document.querySelector('[role="dialog"]:not(#sidebar-drawer)')) {
        return;
      }
      const activeEl = document.activeElement;
      const isFocusInside =
        activeEl instanceof Node &&
        (Boolean(menuRef.current?.contains(activeEl)) ||
          Boolean(triggerRef.current?.contains(activeEl)));
      if (!isFocusInside) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose(true);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        onClose(true);
        return;
      }
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'Home' ||
        e.key === 'End'
      ) {
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>(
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
        const activeIdx = items.findIndex(
          (el) => el === document.activeElement
        );
        const nextIdx =
          e.key === 'ArrowDown'
            ? (activeIdx + 1) % items.length
            : activeIdx <= 0
            ? items.length - 1
            : activeIdx - 1;
        items[nextIdx]?.focus();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (menuRef.current?.contains(target) ||
          triggerRef.current?.contains(target))
      ) {
        return;
      }
      onClose(false);
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (menuRef.current?.contains(target) ||
          triggerRef.current?.contains(target))
      ) {
        return;
      }
      onClose(false);
    };

    const handleViewportChange = (e: Event) => {
      if (e.type === 'scroll') {
        if (
          !(e.target instanceof Node) ||
          menuRef.current?.contains(e.target) ||
          !triggerRef.current ||
          !e.target.contains(triggerRef.current)
        ) {
          return;
        }
      }
      onClose(false);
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
  }, [isOpen, menuRef, triggerRef, onClose]);
}

export interface SidebarProps {
  isMobileDrawerOpen: boolean;
  onMobileDrawerOpenChange: (open: boolean) => void;
  mobileDrawerTriggerRef?: React.RefObject<HTMLButtonElement | null>;
}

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

interface SidebarNewGroupDropButtonProps {
  isCollapsed: boolean;
  isNativeDropActive: boolean;
  collapsedTitle: string;
  activeLabel: string;
  idleLabel: string;
  onNativeDragOver: (e: React.DragEvent<HTMLElement>) => void;
  onNativeDragLeave: (e: React.DragEvent<HTMLElement>) => void;
  onNativeDrop: (e: React.DragEvent<HTMLElement>) => void;
  onClick: () => void;
}

const SidebarNewGroupDropButton = React.memo(
  function SidebarNewGroupDropButton({
    isCollapsed,
    isNativeDropActive,
    collapsedTitle,
    activeLabel,
    idleLabel,
    onNativeDragOver,
    onNativeDragLeave,
    onNativeDrop,
    onClick,
  }: SidebarNewGroupDropButtonProps) {
    const { activeLink } = useWorkspaceDndActive();
    const { setNodeRef, isOver } = useDroppable({
      id: 'sidebar-new-group-drop',
      data: SIDEBAR_NEW_GROUP_DROP_DATA,
    });
    const isDropActive = isNativeDropActive || (Boolean(activeLink) && isOver);

    return (
      <button
        ref={setNodeRef}
        type="button"
        data-testid="sidebar-drop-new-group"
        title={collapsedTitle}
        onDragOver={onNativeDragOver}
        onDragLeave={onNativeDragLeave}
        onDrop={onNativeDrop}
        onClick={onClick}
        className={`w-full rounded-[var(--tf-radius-md)] border border-dashed transition-colors duration-150 tf-press ${
          isCollapsed
            ? 'h-[var(--tf-ctl-lg)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 flex items-center justify-center'
            : 'min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-2 flex items-start gap-2 text-left tf-text-sm font-medium leading-snug'
        } ${
          isDropActive
            ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)] ring-1 ring-[var(--tf-accent)]'
            : 'border-[var(--tf-border-control)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-card-hover)]'
        }`}
      >
        <FolderPlus
          className={`w-4 h-4 shrink-0 ${
            isDropActive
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
          {isDropActive ? activeLabel : idleLabel}
        </span>
      </button>
    );
  }
);

export function Sidebar({
  isMobileDrawerOpen,
  onMobileDrawerOpenChange,
  mobileDrawerTriggerRef: externalMobileDrawerTriggerRef,
}: SidebarProps) {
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
  const moveFolderStep = useLinkStore((s) => s.moveFolderStep);
  const reparentFolder = useLinkStore((s) => s.reparentFolder);
  const deleteFolder = useLinkStore((s) => s.deleteFolder);
  const addLinksBatchToFolder = useLinkStore((s) => s.addLinksBatchToFolder);

  const { mode } = useThemeStore();
  const { t } = useLanguageStore();
  const groupStyles = useMemo(() => getTabGroupStyles(mode), [mode]);

  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(false);

  const [isDrawerMounted, setIsDrawerMounted] = useState(isMobileDrawerOpen);
  const [isDrawerVisualOpen, setIsDrawerVisualOpen] = useState(false);
  const showMobileDrawerPortal = isMobileDrawerOpen || isDrawerMounted;
  const isCollapsed = !showMobileDrawerPortal && isDesktopCollapsed;
  const [isAddingGroup, setIsAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [showEmptyGroupNameError, setShowEmptyGroupNameError] = useState(false);
  const [newGroupParentId, setNewGroupParentId] = useState<string | null>(null);
  const [newGroupColor, setNewGroupColor] = useState<TabGroupColor>('blue');
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<
    Record<string, boolean>
  >({});
  const [hasHydratedCollapsedTree, setHasHydratedCollapsedTree] =
    useState(false);

  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<
    string | null
  >(null);
  const [openRowMenuFolderId, setOpenRowMenuFolderId] = useState<string | null>(
    null
  );
  const [openColorPickerFolderId, setOpenColorPickerFolderId] = useState<
    string | null
  >(null);
  const [colorPickerSnapshot, setColorPickerSnapshot] = useState<Folder | null>(
    null
  );
  const [colorPickerPos, setColorPickerPos] = useState<PopoverPosition | null>(
    null
  );
  const [colorPickerAlign, setColorPickerAlign] = useState<'left' | 'right'>(
    'left'
  );
  const [isReparentSubmenuOpen, setIsReparentSubmenuOpen] = useState(false);
  const [rowMenuSnapshot, setRowMenuSnapshot] = useState<{
    folder: Folder;
    canAddSubgroup: boolean;
    canMoveUp: boolean;
    canMoveDown: boolean;
    reparentTargets: ReparentTargetOption[];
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
  const deleteModalReturnFocusRef = useRef<HTMLElement | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);
  const rowMenuTriggerElRef = useRef<HTMLButtonElement | null>(null);
  const colorPickerPopoverRef = useRef<HTMLDivElement | null>(null);
  const colorPickerTriggerElRef = useRef<HTMLButtonElement | null>(null);
  const reparentToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const reparentListRef = useRef<HTMLDivElement | null>(null);
  const openRowMenuFolderIdRef = useRef<string | null>(openRowMenuFolderId);
  const openColorPickerFolderIdRef = useRef<string | null>(
    openColorPickerFolderId
  );
  const prevWindowWidthRef = useRef<number | null>(null);
  const isMobileDrawerOpenRef = useRef(isMobileDrawerOpen);
  const exportTriggerRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const exportFeedbackTimerRef = useRef<number | null>(null);
  const cancelledEditRef = useRef(false);
  const editingNameRef = useRef('');
  const isComposingNewGroupRef = useRef(false);

  useEffect(() => {
    const clearDragOver = () => setDragOverFolderId(null);
    window.addEventListener('dragend', clearDragOver);
    window.addEventListener('drop', clearDragOver);
    return () => {
      window.removeEventListener('dragend', clearDragOver);
      window.removeEventListener('drop', clearDragOver);
    };
  }, []);

  useEffect(() => {
    const persisted = readPersistedCollapsedTreeIds();
    if (Object.keys(persisted).length > 0) {
      setCollapsedTreeIds((prev) => ({ ...persisted, ...prev }));
    }
    setHasHydratedCollapsedTree(true);
  }, []);

  useEffect(() => {
    if (!hasHydratedCollapsedTree || isLoading || folders.length === 0) return;
    const folderIdSet = new Set(folders.map((f) => f.id));
    setCollapsedTreeIds((prev) => {
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [id, collapsed] of Object.entries(prev)) {
        if (collapsed && folderIdSet.has(id)) {
          next[id] = true;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [hasHydratedCollapsedTree, isLoading, folders]);

  useEffect(() => {
    if (!hasHydratedCollapsedTree) return;
    writePersistedCollapsedTreeIds(collapsedTreeIds);
  }, [hasHydratedCollapsedTree, collapsedTreeIds]);

  useEffect(() => {
    isMobileDrawerOpenRef.current = isMobileDrawerOpen;
  }, [isMobileDrawerOpen]);

  useEffect(() => {
    openRowMenuFolderIdRef.current = openRowMenuFolderId;
  }, [openRowMenuFolderId]);

  useEffect(() => {
    openColorPickerFolderIdRef.current = openColorPickerFolderId;
  }, [openColorPickerFolderId]);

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
    onMobileDrawerOpenChange(true);
  }, [onMobileDrawerOpenChange]);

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
        onMobileDrawerOpenChange(false);
        return;
      }
      setIsDesktopCollapsed(true);
      if (!restoreFocus) return;
      requestAnimationFrame(() => {
        desktopExpandBtnRef.current?.focus();
      });
    },
    [onMobileDrawerOpenChange]
  );

  const closeRowMenu = useCallback((restoreFocus = false) => {
    const targetFolderId = openRowMenuFolderIdRef.current ?? undefined;
    openRowMenuFolderIdRef.current = null;
    setOpenRowMenuFolderId(null);
    setIsReparentSubmenuOpen(false);
    if (restoreFocus) {
      const trigger = rowMenuTriggerElRef.current;
      requestAnimationFrame(() => {
        if (trigger?.isConnected) {
          trigger.focus();
          return;
        }
        if (targetFolderId) {
          const remountedTrigger = document
            .getElementById(`sidebar-folder-${targetFolderId}`)
            ?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
          if (remountedTrigger?.isConnected) {
            remountedTrigger.focus();
          }
        }
      });
    }
  }, []);

  const closeColorPicker = useCallback((restoreFocus = false) => {
    const targetFolderId = openColorPickerFolderIdRef.current ?? undefined;
    openColorPickerFolderIdRef.current = null;
    setOpenColorPickerFolderId(null);
    if (restoreFocus) {
      const trigger = colorPickerTriggerElRef.current;
      requestAnimationFrame(() => {
        if (trigger?.isConnected) {
          trigger.focus();
          return;
        }
        if (targetFolderId) {
          const remountedTrigger = document
            .getElementById(`sidebar-folder-${targetFolderId}`)
            ?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
          if (remountedTrigger?.isConnected) {
            remountedTrigger.focus();
          }
        }
      });
    }
  }, []);

  const openColorPickerForFolder = useCallback(
    (folderId: string, triggerEl: HTMLButtonElement | null) => {
      if (typeof window === 'undefined') return;
      const folder = useLinkStore
        .getState()
        .folders.find((f) => f.id === folderId);
      if (!folder) return;

      const resolvedTrigger =
        triggerEl && triggerEl.isConnected
          ? triggerEl
          : document
              .getElementById(`sidebar-folder-${folderId}`)
              ?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]') ??
            null;
      if (!resolvedTrigger) return;

      setIsExportMenuOpen(false);
      openRowMenuFolderIdRef.current = null;
      setOpenRowMenuFolderId(null);
      setIsReparentSubmenuOpen(false);

      const isDesktop = window.innerWidth >= 768;
      const align: 'left' | 'right' = isDesktop ? 'left' : 'right';
      colorPickerTriggerElRef.current = resolvedTrigger;
      setColorPickerAlign(align);
      setColorPickerPos(
        computePopoverPosition(
          resolvedTrigger,
          isDesktop ? 256 : 312,
          isDesktop ? 196 : 248,
          { align }
        )
      );
      setColorPickerSnapshot(folder);
      openColorPickerFolderIdRef.current = folderId;
      setOpenColorPickerFolderId(folderId);
    },
    []
  );

  const handleSelectFolderColor = useCallback(
    (folderId: string, color: TabGroupColor) => {
      setColorPickerSnapshot((prev) =>
        prev && prev.id === folderId ? { ...prev, color } : prev
      );
      void updateFolder(folderId, { color });
      closeColorPicker(true);
    },
    [updateFolder, closeColorPicker]
  );

  const handleToggleRowMenu = useCallback(
    (folderId: string, triggerEl: HTMLButtonElement) => {
      setIsExportMenuOpen(false);
      closeColorPicker(false);
      if (openRowMenuFolderIdRef.current === folderId) {
        openRowMenuFolderIdRef.current = null;
        setOpenRowMenuFolderId(null);
        setIsReparentSubmenuOpen(false);
        return;
      }
      if (typeof window === 'undefined') return;
      const exists = useLinkStore
        .getState()
        .folders.some((f) => f.id === folderId);
      if (!exists) return;
      const rect = triggerEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const menuWidth = Math.min(248, Math.max(200, vw - 16));
      const approxHeight = vw < 768 ? 364 : 302;
      const left = Math.max(
        8,
        Math.min(rect.right - menuWidth, vw - menuWidth - 8)
      );
      const spaceBelow = vh - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const placeAbove = spaceBelow < approxHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(140, placeAbove ? spaceAbove : spaceBelow);
      rowMenuTriggerElRef.current = triggerEl;
      setIsReparentSubmenuOpen(false);
      setRowMenuPos({
        left,
        ...(placeAbove
          ? { bottom: Math.max(8, vh - rect.top + 6) }
          : { top: Math.max(8, rect.bottom + 6) }),
        maxHeight,
        placeAbove,
      });
      openRowMenuFolderIdRef.current = folderId;
      setOpenRowMenuFolderId(folderId);
    },
    [closeColorPicker]
  );

  const requestDeleteFolder = useCallback((folderId: string) => {
    deleteModalReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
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
    closeColorPicker(false);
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
  }, [isExportMenuOpen, computeExportMenuPosition, closeColorPicker]);

  const handleExportWorkspace = useCallback(
    async (kind: 'bookmarks' | 'json' | 'markdown' | 'html') => {
      if (!hasExportableData) return;
      let ok = false;
      try {
        await useLinkStore.getState().ensureArchivedLinksLoaded();
        const latest = useLinkStore.getState();
        const {
          buildExportFilename,
          buildMarkdownExport,
          buildStandaloneHtmlExport,
          serializeWorkspaceToBookmarksHtml,
          serializeWorkspaceToJson,
          triggerBrowserDownload,
        } = await import('@/lib/workspace-export');
        const content =
          kind === 'bookmarks'
            ? serializeWorkspaceToBookmarksHtml(latest.folders, latest.links)
            : kind === 'json'
            ? serializeWorkspaceToJson(latest.folders, latest.links)
            : kind === 'markdown'
            ? buildMarkdownExport(latest.folders, latest.links)
            : buildStandaloneHtmlExport(latest.folders, latest.links);
        const filename = buildExportFilename(kind);
        const mimeType =
          kind === 'bookmarks' || kind === 'html'
            ? 'text/html;charset=utf-8'
            : kind === 'markdown'
            ? 'text/markdown;charset=utf-8'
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
    [hasExportableData, t.exportWorkspace.exportFailed, closeExportMenu]
  );

  useEffect(() => {
    const handleToggleSidebarEvent = () => {
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        onMobileDrawerOpenChange(!isMobileDrawerOpen);
      } else {
        setIsDesktopCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('tabflow:toggle-sidebar', handleToggleSidebarEvent);
    return () =>
      window.removeEventListener(
        'tabflow:toggle-sidebar',
        handleToggleSidebarEvent
      );
  }, [isMobileDrawerOpen, onMobileDrawerOpenChange]);

  useEffect(() => {
    return () => {
      if (exportFeedbackTimerRef.current !== null) {
        window.clearTimeout(exportFeedbackTimerRef.current);
      }
    };
  }, []);

  usePortalMenuDismiss(
    isExportMenuOpen,
    exportMenuRef,
    exportTriggerRef,
    closeExportMenu
  );

  useEffect(() => {
    setIsExportMenuOpen(false);
    setOpenRowMenuFolderId(null);
    setOpenColorPickerFolderId(null);
    setIsReparentSubmenuOpen(false);
  }, [isCollapsed, isMobileDrawerOpen]);

  const {
    folderTree,
    rootFolders,
    childrenByParentId,
    sortableIdsByParent,
    parentPathByFolderId,
    validParentOptions,
  } = useMemo(() => {
    const tree = buildFolderTreeIndex(folders);
    const roots = tree.childrenByParent.get(null) ?? [];
    const sortableIds = new Map<string, string[]>();
    sortableIds.set(
      '__root__',
      roots.map((f) => `sidebar-folder:${f.id}`)
    );
    for (const [parentId, kids] of tree.childrenByParent.entries()) {
      if (parentId !== null) {
        sortableIds.set(
          parentId,
          kids.map((f) => `sidebar-folder:${f.id}`)
        );
      }
    }
    const parentOptions: { id: string; label: string }[] = [];
    for (const row of tree.rows) {
      if (row.depth + 1 < MAX_FOLDER_DEPTH) {
        const label = row.parentPath
          ? `${row.parentPath} / ${row.folder.name}`
          : row.folder.name;
        parentOptions.push({ id: row.folder.id, label });
      }
    }
    return {
      folderTree: tree,
      rootFolders: roots,
      childrenByParentId: tree.childrenByParent,
      sortableIdsByParent: sortableIds,
      parentPathByFolderId: tree.parentPathById,
      validParentOptions: parentOptions,
    };
  }, [folders]);

  const rowMenuFolder = openRowMenuFolderId
    ? folders.find((f) => f.id === openRowMenuFolderId) ?? null
    : null;
  const rowMenuMeta = useMemo(() => {
    if (!rowMenuFolder) return null;
    const siblingFlags = getFolderSiblingMoveFlags(folderTree, rowMenuFolder);
    const row = folderTree.byId.get(rowMenuFolder.id);
    return {
      folder: rowMenuFolder,
      canAddSubgroup: row
        ? row.depth + 1 < MAX_FOLDER_DEPTH
        : canSetFolderParent(folders, null, rowMenuFolder.id, MAX_FOLDER_DEPTH),
      canMoveUp: siblingFlags.canMoveUp,
      canMoveDown: siblingFlags.canMoveDown,
      reparentTargets: computeReparentTargets(
        folderTree,
        rowMenuFolder,
        MAX_FOLDER_DEPTH
      ),
    };
  }, [folders, folderTree, rowMenuFolder]);

  useEffect(() => {
    if (rowMenuMeta) {
      setRowMenuSnapshot(rowMenuMeta);
    }
  }, [rowMenuMeta]);

  const colorPickerFolder = openColorPickerFolderId
    ? folders.find((f) => f.id === openColorPickerFolderId) ?? null
    : null;

  useEffect(() => {
    if (colorPickerFolder) {
      setColorPickerSnapshot(colorPickerFolder);
    }
  }, [colorPickerFolder]);

  const isRowMenuOpenAny = Boolean(rowMenuFolder);
  const isColorPickerOpenAny = Boolean(colorPickerFolder);
  const rowMenuPresence = useAnimatedPresence(isRowMenuOpenAny, 140);
  const colorPickerPresence = useAnimatedPresence(isColorPickerOpenAny, 140);
  const exportMenuPresence = useAnimatedPresence(isExportMenuOpen, 140);
  const displayedRowMenuFolder =
    rowMenuFolder ?? rowMenuSnapshot?.folder ?? null;
  const displayedColorPickerFolder = colorPickerFolder ?? colorPickerSnapshot;
  const displayedRowMenuCanAddSubgroup = rowMenuMeta
    ? rowMenuMeta.canAddSubgroup
    : rowMenuSnapshot?.canAddSubgroup ?? false;
  const displayedRowMenuCanMoveUp = rowMenuMeta
    ? rowMenuMeta.canMoveUp
    : rowMenuSnapshot?.canMoveUp ?? false;
  const displayedRowMenuCanMoveDown = rowMenuMeta
    ? rowMenuMeta.canMoveDown
    : rowMenuSnapshot?.canMoveDown ?? false;
  const displayedRowMenuReparentTargets = rowMenuMeta
    ? rowMenuMeta.reparentTargets
    : rowMenuSnapshot?.reparentTargets ?? [];

  useEffect(() => {
    if (openRowMenuFolderId && !rowMenuFolder) {
      setOpenRowMenuFolderId(null);
    }
  }, [openRowMenuFolderId, rowMenuFolder]);

  useEffect(() => {
    if (openColorPickerFolderId && !colorPickerFolder) {
      setOpenColorPickerFolderId(null);
    }
  }, [openColorPickerFolderId, colorPickerFolder]);

  useEffect(() => {
    if (!isRowMenuOpenAny) {
      setIsReparentSubmenuOpen(false);
    }
  }, [isRowMenuOpenAny]);

  useEffect(() => {
    if (!isReparentSubmenuOpen) return;
    const frame = requestAnimationFrame(() => {
      reparentListRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [isReparentSubmenuOpen]);

  usePortalMenuDismiss(
    isRowMenuOpenAny,
    rowMenuRef,
    rowMenuTriggerElRef,
    closeRowMenu
  );

  useLayoutEffect(() => {
    if (!isColorPickerOpenAny || !colorPickerTriggerElRef.current) {
      return;
    }
    const triggerEl = colorPickerTriggerElRef.current;
    const isDesktop = window.innerWidth >= 768;
    const align: 'left' | 'right' = isDesktop ? 'left' : 'right';
    setColorPickerAlign(align);
    setColorPickerPos(
      computePopoverPosition(
        triggerEl,
        isDesktop ? 256 : 312,
        isDesktop ? 196 : 248,
        { align }
      )
    );

    const frame = requestAnimationFrame(() => {
      if (triggerEl.isConnected && colorPickerPopoverRef.current) {
        const popRect = colorPickerPopoverRef.current.getBoundingClientRect();
        if (popRect.width > 0 && popRect.height > 0) {
          setColorPickerPos(
            computePopoverPosition(triggerEl, popRect.width, popRect.height, {
              align,
            })
          );
        }
      }
      const activeSwatch =
        colorPickerPopoverRef.current?.querySelector<HTMLButtonElement>(
          'button[aria-pressed="true"]'
        ) ??
        colorPickerPopoverRef.current?.querySelector<HTMLButtonElement>(
          'button[data-swatch-color]'
        );
      activeSwatch?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isColorPickerOpenAny, openColorPickerFolderId]);

  useEffect(() => {
    if (!isColorPickerOpenAny) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        colorPickerPopoverRef.current?.contains(target) ||
        colorPickerTriggerElRef.current?.contains(target)
      ) {
        return;
      }
      closeColorPicker(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        closeColorPicker(false);
        return;
      }
      if (document.querySelector('[role="dialog"]:not(#sidebar-drawer)')) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeColorPicker(true);
        return;
      }
      if (e.key === 'Tab') {
        const buttons = Array.from(
          colorPickerPopoverRef.current?.querySelectorAll<HTMLButtonElement>(
            'button[data-swatch-color]:not(:disabled)'
          ) ?? []
        );
        if (buttons.length > 0) {
          const active = document.activeElement;
          const atFirst = active === buttons[0];
          const atLast = active === buttons[buttons.length - 1];
          if ((!e.shiftKey && atLast) || (e.shiftKey && atFirst)) {
            e.preventDefault();
            closeColorPicker(true);
          }
        }
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (colorPickerPopoverRef.current?.contains(target) ||
          colorPickerTriggerElRef.current?.contains(target))
      ) {
        return;
      }
      closeColorPicker(false);
    };

    const handleViewportChange = (e: Event) => {
      if (e.type === 'scroll') {
        if (
          !(e.target instanceof Node) ||
          colorPickerPopoverRef.current?.contains(e.target) ||
          !colorPickerTriggerElRef.current ||
          !e.target.contains(colorPickerTriggerElRef.current)
        ) {
          return;
        }
      }
      closeColorPicker(false);
    };

    const handleExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        closeColorPicker(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('focusin', handleFocusIn);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
    };
  }, [isColorPickerOpenAny, closeColorPicker]);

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

  const countsByFolderId = useMemo(() => {
    const direct = new Map<string, number>();
    for (const link of links) {
      if (link.folder_id) {
        direct.set(link.folder_id, (direct.get(link.folder_id) ?? 0) + 1);
      }
    }
    const totals = new Map<string, number>();
    const computeTotal = (folderId: string): number => {
      const cached = totals.get(folderId);
      if (cached !== undefined) return cached;
      totals.set(folderId, 0);
      let sum = direct.get(folderId) ?? 0;
      const kids = childrenByParentId.get(folderId);
      if (kids) {
        for (const child of kids) {
          sum += computeTotal(child.id);
        }
      }
      totals.set(folderId, sum);
      return sum;
    };
    for (const root of rootFolders) {
      computeTotal(root.id);
    }
    for (const folder of folders) {
      if (!totals.has(folder.id)) {
        computeTotal(folder.id);
      }
    }
    return totals;
  }, [folders, rootFolders, links, childrenByParentId]);

  const handleCloseDeleteModal = useCallback(() => {
    closeDeleteModal(true);
  }, [closeDeleteModal]);

  const expandTreeAncestors = useCallback((folderId: string) => {
    const ancestorIds = getFolderAncestors(
      useLinkStore.getState().folders,
      folderId
    ).map((a) => a.id);
    setCollapsedTreeIds((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of [folderId, ...ancestorIds]) {
        if (next[id]) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const handleConfirmDeleteFolder = useCallback(
    async (folderId: string) => {
      const removedIds = getDescendantFolderIds(
        useLinkStore.getState().folders,
        folderId
      );
      closeDeleteModal(false);
      await deleteFolder(folderId);
      setCollapsedTreeIds((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of removedIds) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (newGroupTriggerRef.current?.isConnected) {
            newGroupTriggerRef.current.focus();
          }
        });
      });
    },
    [closeDeleteModal, deleteFolder]
  );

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

  const handleDrawerEscape = useCallback(() => {
    if (document.querySelector('[role="dialog"]:not(#sidebar-drawer)')) {
      return;
    }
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
  }, [isAddingGroup, closeSidebar]);

  useModalFocusTrap({
    isOpen:
      isMobileDrawerOpen &&
      !isDeleteModalOpen &&
      !isExportMenuOpen &&
      !isRowMenuOpenAny &&
      !isColorPickerOpenAny,
    dialogRef: drawerContainerRef,
    onClose: editingFolderId ? undefined : handleDrawerEscape,
  });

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
        onMobileDrawerOpenChange(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [onMobileDrawerOpenChange]);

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
        expandTreeAncestors(parentIdToExpand);
      }
      setNewGroupName('');
      setNewGroupParentId(null);
      setShowEmptyGroupNameError(false);
      setIsAddingGroup(false);
      setActiveFolderId(created.id);
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        onMobileDrawerOpenChange(false);
      } else {
        requestAnimationFrame(() => {
          const el = document.getElementById(`sidebar-folder-${created.id}`);
          el?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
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
    setCollapsedTreeIds((prev) => {
      if (prev[folderId]) {
        const next = { ...prev };
        delete next[folderId];
        return next;
      }
      return { ...prev, [folderId]: true };
    });
  }, []);

  const handleStartAddSubfolder = useCallback(
    (parentId: string) => {
      const latestFolders = useLinkStore.getState().folders;
      if (!canSetFolderParent(latestFolders, null, parentId, MAX_FOLDER_DEPTH)) {
        return;
      }
      setIsDesktopCollapsed(false);
      expandTreeAncestors(parentId);
      setNewGroupParentId(parentId);
      setNewGroupColor(pickNextTabGroupColor(latestFolders.length));
      setShowEmptyGroupNameError(false);
      setIsAddingGroup(true);
    },
    [expandTreeAncestors]
  );

  const handleMoveFolderStepFromMenu = useCallback(
    (folderId: string, direction: 'up' | 'down') => {
      closeRowMenu(false);
      void moveFolderStep(folderId, direction);
      requestAnimationFrame(() => {
        const rowEl = document.getElementById(`sidebar-folder-${folderId}`);
        rowEl?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
        const triggerBtn = rowEl?.querySelector<HTMLButtonElement>(
          'button[aria-haspopup="menu"]'
        );
        if (triggerBtn?.isConnected) {
          triggerBtn.focus();
        }
      });
    },
    [closeRowMenu, moveFolderStep]
  );

  const handleReparentFolderFromMenu = useCallback(
    (folderId: string, targetParentId: string | null) => {
      closeRowMenu(false);
      if (targetParentId) {
        expandTreeAncestors(targetParentId);
      }
      void reparentFolder(folderId, targetParentId);
      requestAnimationFrame(() => {
        const rowEl = document.getElementById(`sidebar-folder-${folderId}`);
        rowEl?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
        const triggerBtn = rowEl?.querySelector<HTMLButtonElement>(
          'button[aria-haspopup="menu"]'
        );
        if (triggerBtn?.isConnected) {
          triggerBtn.focus();
        }
      });
    },
    [closeRowMenu, expandTreeAncestors, reparentFolder]
  );

  const createGroupsFromParsedDrop = useCallback(
    async (parsed: ParsedTabGroupDrop) => {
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
    },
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
              await reparentFolder(sourceFolder.id, targetParentId);
              const updatedSource = useLinkStore
                .getState()
                .folders.find((f) => f.id === sourceFolder.id);
              if ((updatedSource?.parent_id ?? null) === targetParentId) {
                if (targetParentId) {
                  expandTreeAncestors(targetParentId);
                }
                await reorderFolders(sourceFolder.id, targetFolder.id, position);
              }
            }
          } else {
            await reorderFolders(sourceFolder.id, targetFolder.id, position);
          }
        }
        return;
      }

      const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
      const { parseTabGroupFromDataTransferAsync } = await import(
        '@/lib/tab-group-drop'
      );
      const parsed = await parseTabGroupFromDataTransferAsync(
        dataTransferSnapshot
      );
      if (parsed.tabs.length > 0 || parsed.backup) {
        if (
          parsed.backup ||
          parsed.isStructuredBookmark ||
          Boolean(parsed.groupName) ||
          (parsed.groups && parsed.groups.length > 1)
        ) {
          await createGroupsFromParsedDrop(parsed);
          return;
        }
        await addLinksBatchToFolder(
          targetFolderId,
          parsed.tabs.map((tab) => ({
            url: tab.url,
            title: tab.title,
            tags: tab.tags ?? [],
            status: LinkStatus.UNREAD,
          }))
        );
        return;
      }

      await createEmptyBookmarkGroupFromSidebar(parsed.groupName);
    },
    [
      addLinksBatchToFolder,
      createEmptyBookmarkGroupFromSidebar,
      createGroupsFromParsedDrop,
      expandTreeAncestors,
      reorderFolders,
      reparentFolder,
    ]
  );

  const handleDropToCreateSidebarGroup = useCallback(
    async (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverFolderId(null);

      if (
        e.dataTransfer.getData('application/x-tabflow-folder-id') ||
        Array.from(e.dataTransfer?.types ?? []).includes(
          'application/x-tabflow-folder-id'
        )
      ) {
        return;
      }

      const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
      const { parseTabGroupFromDataTransferAsync } = await import(
        '@/lib/tab-group-drop'
      );
      const parsed = await parseTabGroupFromDataTransferAsync(
        dataTransferSnapshot
      );
      if (parsed.tabs.length > 0 || parsed.backup) {
        await createGroupsFromParsedDrop(parsed);
        return;
      }

      await createEmptyBookmarkGroupFromSidebar(parsed.groupName);
    },
    [createEmptyBookmarkGroupFromSidebar, createGroupsFromParsedDrop]
  );

  const handleFocusGroupOnBoard = useCallback(
    (folderId: string) => {
      setActiveFolderId(folderId);
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        onMobileDrawerOpenChange(false);
      }
      requestAnimationFrame(() => scrollToBoardColumn(folderId));
    },
    [setActiveFolderId, onMobileDrawerOpenChange]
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

  const handleNewGroupDropDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      if (
        Array.from(e.dataTransfer?.types ?? []).includes(
          'application/x-tabflow-folder-id'
        )
      ) {
        return;
      }
      e.preventDefault();
      setDragOverFolderId((prev) =>
        prev === '__sidebar_new_group__' ? prev : '__sidebar_new_group__'
      );
    },
    []
  );

  const handleNewGroupDropDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        setDragOverFolderId((prev) =>
          prev === '__sidebar_new_group__' ? null : prev
        );
      }
    },
    []
  );

  const handleNewGroupDropClick = useCallback(() => {
    setIsDesktopCollapsed(false);
    setNewGroupParentId(null);
    setShowEmptyGroupNameError(false);
    setIsAddingGroup(true);
  }, []);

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
                onCompositionStart={() => {
                  isComposingNewGroupRef.current = true;
                }}
                onCompositionEnd={(e) => {
                  isComposingNewGroupRef.current = false;
                  setNewGroupName(
                    truncateUtf8(e.currentTarget.value, MAX_FOLDER_NAME_BYTES)
                  );
                }}
                onChange={(e) => {
                  const raw = e.target.value;
                  const isComposing =
                    isComposingNewGroupRef.current ||
                    Boolean((e.nativeEvent as InputEvent).isComposing);
                  setNewGroupName(
                    isComposing ? raw : truncateUtf8(raw, MAX_FOLDER_NAME_BYTES)
                  );
                  if (showEmptyGroupNameError) {
                    setShowEmptyGroupNameError(false);
                  }
                }}
                onBlur={() => {
                  isComposingNewGroupRef.current = false;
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
                surfaceBgVar="var(--tf-surface)"
                headerLabel={t.chromeImport.colorLabel}
                columnsClass="grid-cols-6 gap-0.5 md:gap-1 touch:gap-0.5 justify-items-center"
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
                onMobileDrawerOpenChange(false);
              }
            }}
            title={t.sidebar.allSavedTabs}
            aria-label={isCollapsed ? t.sidebar.allSavedTabs : undefined}
            aria-current={activeFolderId === null ? 'page' : undefined}
            className={`w-full shrink-0 flex items-center ${
              isCollapsed
                ? 'justify-center h-[var(--tf-ctl-lg)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 border'
                : 'justify-between min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] pl-2.5 pr-[calc(44px+6px)] md:pr-[calc(var(--tf-ctl-sm)+6px)] touch:pr-[calc(44px+6px)] py-2 md:py-1.5 touch:py-2 border-l-2'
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

                <SidebarNewGroupDropButton
                  isCollapsed={isCollapsed}
                  isNativeDropActive={
                    dragOverFolderId === '__sidebar_new_group__'
                  }
                  collapsedTitle={t.sidebar.dropNewGroupCollapsedTitle}
                  activeLabel={t.sidebar.dropNewGroupActive}
                  idleLabel={t.sidebar.dropNewGroupLabel}
                  onNativeDragOver={handleNewGroupDropDragOver}
                  onNativeDragLeave={handleNewGroupDropDragLeave}
                  onNativeDrop={handleDropToCreateSidebarGroup}
                  onClick={handleNewGroupDropClick}
                />
              </>
            )}
          </div>
        </div>
      </div>

      <div className="shrink-0 border-t border-[var(--tf-border)] p-2 space-y-1">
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
        {!isCollapsed && (
          <nav
            aria-label={`${t.header.privacyPolicy} & ${t.header.termsOfService}`}
            data-testid="sidebar-legal-links"
            className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 pt-0.5 px-1"
          >
            <Link
              href="/privacy"
              onClick={() => {
                if (showMobileDrawerPortal) {
                  onMobileDrawerOpenChange(false);
                }
              }}
              className="inline-flex items-center min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-1.5 rounded-[var(--tf-radius-sm)] tf-text-sm text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:underline transition-colors"
            >
              {t.header.privacyPolicy}
            </Link>
            <span aria-hidden="true" className="text-[var(--tf-border-strong)]">
              ·
            </span>
            <Link
              href="/terms"
              onClick={() => {
                if (showMobileDrawerPortal) {
                  onMobileDrawerOpenChange(false);
                }
              }}
              className="inline-flex items-center min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-1.5 rounded-[var(--tf-radius-sm)] tf-text-sm text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:underline transition-colors"
            >
              {t.header.termsOfService}
            </Link>
          </nav>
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

      <DeleteGroupConfirmModal
        folder={folderPendingDelete}
        subgroupCount={pendingDeleteSubgroupCount}
        tabCount={pendingDeleteTabCount}
        onCancel={handleCloseDeleteModal}
        onConfirm={handleConfirmDeleteFolder}
      />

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
            className={`z-50 overflow-y-auto min-w-[224px] max-w-[min(280px,calc(100vw-1rem))] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover tf-popover-pop flex flex-col gap-0.5 ${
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
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-2 md:py-1.5 touch:py-2 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
              >
                <Pencil
                  className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{t.sidebar.renameGroupBtn}</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              data-testid={`sidebar-folder-change-color-${displayedRowMenuFolder.id}`}
              onClick={() => {
                if (rowMenuPresence.isClosing) return;
                openColorPickerForFolder(
                  displayedRowMenuFolder.id,
                  rowMenuTriggerElRef.current
                );
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  if (rowMenuPresence.isClosing) return;
                  e.preventDefault();
                  e.stopPropagation();
                  openColorPickerForFolder(
                    displayedRowMenuFolder.id,
                    rowMenuTriggerElRef.current
                  );
                }
              }}
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center justify-between gap-2 px-2.5 py-2 md:py-1.5 touch:py-2 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Palette
                  className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">{t.board.changeColorTitle}</span>
                <span className="sr-only">
                  ({t.board.colors[displayedRowMenuFolder.color ?? 'blue']})
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span
                  aria-hidden="true"
                  style={
                    {
                      '--tf-swatch-color': (
                        groupStyles[displayedRowMenuFolder.color ?? 'blue'] ??
                        groupStyles.blue
                      ).hex,
                      '--tf-swatch-offset': 'var(--tf-elevated)',
                    } as React.CSSProperties
                  }
                  className={`tf-color-swatch-dot w-3 h-3 rounded-full shrink-0 ${
                    (
                      groupStyles[displayedRowMenuFolder.color ?? 'blue'] ??
                      groupStyles.blue
                    ).dot
                  }`}
                />
                <ChevronRight
                  className="w-3.5 h-3.5 shrink-0 text-[var(--tf-text-muted)]"
                  aria-hidden="true"
                />
              </span>
            </button>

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
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-2 md:py-1.5 touch:py-2 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-50 rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
            >
              <FolderPlus
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
                aria-hidden="true"
              />
              <span>{t.sidebar.addSubfolderTitle}</span>
            </button>

            <div
              role="separator"
              className="my-0.5 h-px bg-[var(--tf-border)] shrink-0"
            />

            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-folder-move-up"
              disabled={!displayedRowMenuCanMoveUp}
              onClick={() => {
                if (rowMenuPresence.isClosing || !displayedRowMenuCanMoveUp) {
                  return;
                }
                handleMoveFolderStepFromMenu(displayedRowMenuFolder.id, 'up');
              }}
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-2 md:py-1.5 touch:py-2 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-45 rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
            >
              <ArrowUp
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
                aria-hidden="true"
              />
              <span>{t.lane.moveGroupUp}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-folder-move-down"
              disabled={!displayedRowMenuCanMoveDown}
              onClick={() => {
                if (rowMenuPresence.isClosing || !displayedRowMenuCanMoveDown) {
                  return;
                }
                handleMoveFolderStepFromMenu(displayedRowMenuFolder.id, 'down');
              }}
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-2 md:py-1.5 touch:py-2 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-45 rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
            >
              <ArrowDown
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
                aria-hidden="true"
              />
              <span>{t.lane.moveGroupDown}</span>
            </button>

            <button
              ref={reparentToggleBtnRef}
              type="button"
              role="menuitem"
              data-testid="sidebar-folder-reparent-toggle"
              aria-expanded={isReparentSubmenuOpen}
              aria-controls="sidebar-folder-reparent-list"
              onClick={() => {
                if (rowMenuPresence.isClosing) return;
                setIsReparentSubmenuOpen((prev) => !prev);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' && !isReparentSubmenuOpen) {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsReparentSubmenuOpen(true);
                  requestAnimationFrame(() => {
                    const firstTarget =
                      reparentListRef.current?.querySelector<HTMLButtonElement>(
                        '[role="menuitem"]:not(:disabled)'
                      );
                    firstTarget?.focus();
                  });
                } else if (e.key === 'ArrowLeft' && isReparentSubmenuOpen) {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsReparentSubmenuOpen(false);
                }
              }}
              className={`w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center justify-between gap-2 px-2.5 py-2 md:py-1.5 touch:py-2 text-left tf-text-sm font-medium rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap ${
                isReparentSubmenuOpen
                  ? 'text-[var(--tf-text)] bg-[var(--tf-card)]'
                  : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <FolderInput
                  className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">{t.lane.moveToParentGroup}</span>
              </span>
              <ChevronRight
                className={`w-3.5 h-3.5 shrink-0 text-[var(--tf-text-muted)] transition-transform duration-150 ${
                  isReparentSubmenuOpen ? 'rotate-90' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {isReparentSubmenuOpen && (
              <div
                ref={reparentListRef}
                id="sidebar-folder-reparent-list"
                role="group"
                aria-label={t.lane.moveToParentGroup}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsReparentSubmenuOpen(false);
                    reparentToggleBtnRef.current?.focus();
                  }
                }}
                className="ml-2 pl-2 border-l border-[var(--tf-border)] flex flex-col gap-0.5 py-0.5 max-h-48 overflow-y-auto"
              >
                {displayedRowMenuFolder.parent_id !== null && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="sidebar-folder-reparent-root"
                    onClick={() => {
                      if (rowMenuPresence.isClosing) return;
                      handleReparentFolderFromMenu(
                        displayedRowMenuFolder.id,
                        null
                      );
                    }}
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] flex items-center gap-2 px-2 py-1.5 md:py-1 touch:py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press"
                  >
                    <CornerLeftUp
                      className="w-3.5 h-3.5 shrink-0 text-[var(--tf-text-muted)]"
                      aria-hidden="true"
                    />
                    <span className="truncate">{t.lane.moveToRootLevel}</span>
                  </button>
                )}

                {displayedRowMenuReparentTargets.map((target) => {
                  const targetStyle =
                    groupStyles[target.folder.color ?? 'blue'] ??
                    groupStyles.blue;
                  return (
                    <button
                      key={target.folder.id}
                      type="button"
                      role="menuitem"
                      data-testid={`sidebar-folder-reparent-target-${target.folder.id}`}
                      title={target.label}
                      onClick={() => {
                        if (rowMenuPresence.isClosing) return;
                        handleReparentFolderFromMenu(
                          displayedRowMenuFolder.id,
                          target.folder.id
                        );
                      }}
                      className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] flex items-center gap-2 px-2 py-1.5 md:py-1 touch:py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press"
                    >
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full shrink-0 ${targetStyle.dot}`}
                      />
                      <span className="truncate">{target.label}</span>
                    </button>
                  );
                })}

                {displayedRowMenuFolder.parent_id === null &&
                  displayedRowMenuReparentTargets.length === 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled
                      data-testid="sidebar-folder-reparent-empty"
                      className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] flex items-center px-2 py-1.5 md:py-1 touch:py-1.5 text-left tf-text-sm text-[var(--tf-text-muted)] opacity-60 rounded-[var(--tf-radius-md)] cursor-not-allowed"
                    >
                      <span className="truncate">{t.lane.noOtherGroups}</span>
                    </button>
                  )}
              </div>
            )}

            <div
              role="separator"
              className="my-0.5 h-px bg-[var(--tf-border)] shrink-0"
            />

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
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-2 md:py-1.5 touch:py-2 text-left tf-text-sm font-medium text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap"
            >
              <Trash2
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4 shrink-0"
                aria-hidden="true"
              />
              <span>{t.sidebar.deleteGroupTitle}</span>
            </button>
          </div>,
          document.body
        )}

      {colorPickerPresence.shouldRender &&
        displayedColorPickerFolder &&
        colorPickerPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={colorPickerPopoverRef}
            id={`sidebar-color-picker-${displayedColorPickerFolder.id}`}
            data-testid={`sidebar-color-picker-${displayedColorPickerFolder.id}`}
            aria-hidden={colorPickerPresence.isClosing || undefined}
            inert={colorPickerPresence.isClosing}
            data-state={colorPickerPresence.dataState}
            onAnimationEnd={colorPickerPresence.handleAnimationEnd}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              left: `${colorPickerPos.left}px`,
              ...(colorPickerPos.placeAbove
                ? { bottom: `${colorPickerPos.bottom}px` }
                : { top: `${colorPickerPos.top}px` }),
              maxHeight: `${colorPickerPos.maxHeight}px`,
            }}
            className={`z-50 overflow-y-auto p-2.5 sm:p-3 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover tf-popover-pop w-max max-w-[calc(100vw-1rem)] ${
              colorPickerPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
            } ${
              colorPickerPos.placeAbove
                ? colorPickerAlign === 'left'
                  ? 'origin-bottom-left'
                  : 'origin-bottom-right'
                : colorPickerAlign === 'left'
                ? 'origin-top-left'
                : 'origin-top-right'
            }`}
          >
            <ColorSwatchPicker
              selectedColor={displayedColorPickerFolder.color ?? 'blue'}
              onSelect={(cKey) => {
                if (colorPickerPresence.isClosing) return;
                handleSelectFolderColor(displayedColorPickerFolder.id, cKey);
              }}
              getColorLabel={(cKey) => t.board.colors[cKey]}
              groupAriaLabel={t.board.changeColorAria(
                displayedColorPickerFolder.name
              )}
              headerLabel={t.board.changeColorTitle}
              surfaceBgVar="var(--tf-elevated)"
              columnsClass="grid-cols-6 gap-0.5 sm:gap-1 md:gap-1.5 justify-items-center"
            />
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
            className={`z-50 max-h-[calc(100dvh-16px)] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover tf-popover-pop p-1 space-y-0.5 origin-bottom ${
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

            <button
              type="button"
              role="menuitem"
              data-testid="export-markdown-btn"
              disabled={!hasExportableData}
              onClick={() => {
                if (exportMenuPresence.isClosing) return;
                void handleExportWorkspace('markdown');
              }}
              className="w-full min-h-[44px] md:min-h-0 touch:min-h-[44px] text-left flex items-start gap-2.5 px-2.5 py-2 rounded-[var(--tf-radius-md)] tf-text-sm transition-colors duration-150 enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-50 tf-press"
            >
              <FileText
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-[var(--tf-text)]">
                  {t.exportWorkspace.markdownLabel}
                </span>
                <span className="block tf-text-sm text-[var(--tf-text-muted)] mt-0.5">
                  {t.exportWorkspace.markdownDesc}
                </span>
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="export-standalone-html-btn"
              disabled={!hasExportableData}
              onClick={() => {
                if (exportMenuPresence.isClosing) return;
                void handleExportWorkspace('html');
              }}
              className="w-full min-h-[44px] md:min-h-0 touch:min-h-[44px] text-left flex items-start gap-2.5 px-2.5 py-2 rounded-[var(--tf-radius-md)] tf-text-sm transition-colors duration-150 enabled:hover:bg-[var(--tf-card-hover)] disabled:opacity-50 tf-press"
            >
              <Globe
                className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-[var(--tf-text)]">
                  {t.exportWorkspace.standaloneHtmlLabel}
                </span>
                <span className="block tf-text-sm text-[var(--tf-text-muted)] mt-0.5">
                  {t.exportWorkspace.standaloneHtmlDesc}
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

