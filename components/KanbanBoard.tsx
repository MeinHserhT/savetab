'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  ExternalLink,
  FolderPlus,
  Globe,
  Info,
  Loader2,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import {
  resolveActiveBackgroundSrc,
  useBackgroundStore,
} from '@/store/useBackgroundStore';
import { getLaneTransparencyCssVars } from '@/lib/background-presets';
import { useWorkspaceDnd } from '@/components/WorkspaceDndProvider';
import { WorkspaceBackgroundLayer } from '@/components/WorkspaceBackgroundLayer';
import {
  clusterGroupLinksBySource,
  getFolderAncestors,
  sanitizeFolderNameInput,
  sortGroupLinks,
  toHttpUrlOrEmpty,
} from '@/lib/kanban-rules';
import {
  Folder,
  LinkItem,
  LinkStatus,
  TabGroupColor,
} from '@/lib/types';
import {
  createFoldersFromParsedDrop,
  findDraggedInternalLink,
  moveLinkToNewDefaultGroup,
  ParsedTabGroupDrop,
  parseTabGroupFromDataTransferAsync,
  parseTabGroupFromTextOrHtml,
  pickNextTabGroupColor,
  readBookmarkFileText,
  scrollContainerBy,
  scrollToBoardColumn,
} from '@/lib/tab-group-drop';
import { IconSwap } from '@/components/IconSwap';
import {
  formatShortcutCopy,
  useIsMacPlatform,
} from '@/lib/platform';
import { useAnimatedPresence } from '@/lib/usePresence';
import {
  getTabGroupCssVars,
  getTabGroupStyles,
  TabGroupStyleEntry,
} from '@/components/kanban/tab-group-styles';
import {
  LaneClusterEntry,
  LaneColumn,
} from '@/components/kanban/LaneColumn';

export interface KanbanBoardProps {
  onOpenAddModal: (defaultStatus?: LinkStatus, defaultFolderId?: string) => void;
  onOpenImportModal?: () => void;
  isMobileDrawerOpen?: boolean;
  onOpenMobileDrawer?: () => void;
  mobileDrawerTriggerRef?: React.RefObject<HTMLButtonElement | null>;
}

const EMPTY_LINKS: LinkItem[] = [];
const EMPTY_IDS: string[] = [];
const EMPTY_CLUSTER_ITEMS: LaneClusterEntry['items'] = [];
const OPEN_ALL_CONFIRM_THRESHOLD = 10;
const DIALOG_FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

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

      const sorted = sortGroupLinks(rawLinks);
      const { items } = clusterGroupLinksBySource(sorted);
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
}: {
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
}) {
  const { activeLink, overFolderId } = useWorkspaceDnd();
  const { setNodeRef, isOver } = useDroppable({
    id: `bottom-folder:${group.id}`,
    data: { type: 'folder', folderId: group.id, folder: group },
  });

  const isDropTarget =
    isNativeDropTarget ||
    (Boolean(activeLink) && (isOver || overFolderId === group.id));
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
      className={`tf-bottom-nav-group inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 touch:px-3 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] tf-text-sm tf-press whitespace-nowrap shrink-0 border transition-[color,background-color,border-color,scale] duration-150 ease-out ${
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

export function KanbanBoard({
  onOpenAddModal,
  onOpenImportModal,
  isMobileDrawerOpen = false,
  onOpenMobileDrawer,
  mobileDrawerTriggerRef,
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
  const clearNotice = useLinkStore((s) => s.clearNotice);
  const notifyPopupsBlocked = useLinkStore((s) => s.notifyPopupsBlocked);
  const clearHighlightedLinkId = useLinkStore((s) => s.clearHighlightedLinkId);
  const addLink = useLinkStore((s) => s.addLink);
  const updateLink = useLinkStore((s) => s.updateLink);
  const reorderLink = useLinkStore((s) => s.reorderLink);
  const deleteLink = useLinkStore((s) => s.deleteLink);
  const restoreDeletedLink = useLinkStore((s) => s.restoreDeletedLink);
  const undoLastDelete = useLinkStore((s) => s.undoLastDelete);
  const createFolder = useLinkStore((s) => s.createFolder);
  const createFolderWithLinks = useLinkStore((s) => s.createFolderWithLinks);
  const importWorkspaceBackup = useLinkStore((s) => s.importWorkspaceBackup);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const reorderFolders = useLinkStore((s) => s.reorderFolders);

  const mode = useThemeStore((s) => s.mode);
  const t = useLanguageStore((s) => s.t);
  const isMac = useIsMacPlatform();
  const bgKind = useBackgroundStore((s) => s.config.kind);
  const bgPresetId = useBackgroundStore((s) => s.config.presetId);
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
        { kind: bgKind, presetId: bgPresetId, customUrl: bgCustomUrl },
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
  const {
    activeLink: dndActiveLink,
    overFolderId: dndOverFolderId,
    overLinkId: dndOverLinkId,
    overPosition: dndOverPosition,
    isOverNewGroupZone: dndIsOverNewGroupZone,
  } = useWorkspaceDnd();
  const { setNodeRef: setNewGroupDropNodeRef, isOver: isDndOverNewGroup } =
    useDroppable({
      id: 'new-group-drop-zone',
      data: { type: 'new-group' },
    });
  const groupStyles = getTabGroupStyles(mode);

  const [draggedLinkId, setDraggedLinkId] = useState<string | null>(null);
  const [linkDropTarget, setLinkDropTarget] = useState<{
    linkId: string;
    groupId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  const isNewGroupDropActive =
    dragOverGroupId === '__new_group_drop__' ||
    isDndOverNewGroup ||
    dndIsOverNewGroupZone;
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const [folderDropTarget, setFolderDropTarget] = useState<{
    groupId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [openColorPickerId, setOpenColorPickerId] = useState<string | null>(null);
  const [openActionsMenuId, setOpenActionsMenuId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [bookmarkDropAssist, setBookmarkDropAssist] = useState<{
    folderId: string;
    folderName: string;
  } | null>(null);
  const [isExternalBoardDragOver, setIsExternalBoardDragOver] = useState(false);
  const [pendingOpenAll, setPendingOpenAll] = useState<{
    links: LinkItem[];
    groupName: string;
  } | null>(null);

  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const bottomNavListRef = useRef<HTMLDivElement | null>(null);
  const boardBookmarkFileInputRef = useRef<HTMLInputElement | null>(null);
  const openAllModalRef = useRef<HTMLDivElement | null>(null);
  const openAllCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const openAllReturnFocusRef = useRef<HTMLElement | null>(null);

  // Refs keep drag/edit callbacks referentially stable so React.memo on LaneColumn,
  // TabSubGroup, TabCard, and BottomNavFolderButton holds across drag/hover/edit updates.
  const draggedLinkIdRef = useRef<string | null>(null);
  const dndActiveLinkRef = useRef<LinkItem | null>(dndActiveLink);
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
    dndActiveLinkRef.current = dndActiveLink;
  }, [dndActiveLink]);

  useEffect(() => {
    draggedLinkIdRef.current = draggedLinkId;
  }, [draggedLinkId]);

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

  const setDraggedLinkIdSync = useCallback((next: string | null) => {
    draggedLinkIdRef.current = next;
    setDraggedLinkId(next);
  }, []);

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

  const isOpenAllModalOpen = Boolean(pendingOpenAll);

  const closeOpenAllModal = useCallback((restoreFocus = true) => {
    setPendingOpenAll(null);
    const target = openAllReturnFocusRef.current;
    openAllReturnFocusRef.current = null;
    if (restoreFocus && target) {
      // Wait two frames so app/page.tsx processes delta:-1 and clears inert on <main> before focusing.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (target.isConnected) {
            target.focus();
          }
        });
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpenAllModalOpen) return;
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    const frame = requestAnimationFrame(() => {
      openAllCancelBtnRef.current?.focus();
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeOpenAllModal(true);
        return;
      }
      if (e.key !== 'Tab' || !openAllModalRef.current) return;
      const focusables = Array.from(
        openAllModalRef.current.querySelectorAll<HTMLElement>(
          DIALOG_FOCUSABLE_SELECTOR
        )
      );
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (!openAllModalRef.current.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, [isOpenAllModalOpen, closeOpenAllModal]);

  useEffect(() => {
    const clearExternalDrag = () => setIsExternalBoardDragOver(false);
    window.addEventListener('dragend', clearExternalDrag);
    window.addEventListener('drop', clearExternalDrag);
    return () => {
      window.removeEventListener('dragend', clearExternalDrag);
      window.removeEventListener('drop', clearExternalDrag);
    };
  }, []);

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
    if (
      workspaceNotice.kind === 'same-website-grouped' &&
      workspaceNotice.folderId
    ) {
      setActiveFolderId(workspaceNotice.folderId);
      requestAnimationFrame(() =>
        scrollToBoardColumn(workspaceNotice.folderId)
      );
    }
    const timer = window.setTimeout(() => {
      clearNotice();
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [workspaceNotice, clearNotice, setActiveFolderId]);

  useEffect(() => {
    const handleUndoKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey || e.shiftKey) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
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
      e.preventDefault();
      void undoLastDelete();
    };
    window.addEventListener('keydown', handleUndoKeyDown);
    return () => window.removeEventListener('keydown', handleUndoKeyDown);
  }, [undoLastDelete]);

  useEffect(() => {
    if (!highlightedLinkId) return;
    const state = useLinkStore.getState();
    const targetLink = state.links.find((l) => l.id === highlightedLinkId);
    const hasFolder = Boolean(
      targetLink?.folder_id &&
        state.folders.some((f) => f.id === targetLink.folder_id)
    );
    const targetFolderId = hasFolder ? targetLink!.folder_id! : '__ungrouped__';

    if (hasFolder) {
      setActiveFolderId(targetFolderId);
    } else {
      setActiveFolderId(null);
    }

    const focusAndScrollTimer = window.setTimeout(() => {
      scrollToBoardColumn(targetFolderId, highlightedLinkId);
    }, 50);

    const clearTimer = window.setTimeout(() => {
      clearHighlightedLinkId();
    }, 4500);

    return () => {
      window.clearTimeout(focusAndScrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightedLinkId, highlightNonce, clearHighlightedLinkId, setActiveFolderId]);

  useEffect(() => {
    if (!newlyCreatedGroupId) return;
    const targetFolder = folders.find((f) => f.id === newlyCreatedGroupId);
    if (!targetFolder) return;

    setActiveFolderId(newlyCreatedGroupId);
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
          : bookmarkDropAssist?.folderId ?? null;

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
    [bookmarkDropAssist?.folderId, createFolder, t.board.defaultNewGroupName]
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
        bookmarkDropAssist?.folderId ?? state.activeFolderId ?? null;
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
                  for (const tab of firstSec.tabs) {
                    await addLink({
                      url: tab.url,
                      title: tab.title,
                      folder_id: candidateEmptyFolder.id,
                      tags: ['saved-tab'],
                      status: LinkStatus.UNREAD,
                    });
                  }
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
        for (const tab of parsed.tabs) {
          await addLink({
            url: tab.url,
            title: tab.title,
            folder_id: candidateEmptyFolder.id,
            tags: ['saved-tab'],
            status: LinkStatus.UNREAD,
          });
        }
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
        tags: ['saved-tab'],
        status: LinkStatus.UNREAD,
      });
      return true;
    },
    [
      bookmarkDropAssist?.folderId,
      t.board.defaultNewGroupName,
      updateFolder,
      addLink,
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
      const parsed = parseTabGroupFromTextOrHtml(rawText, rawHtml, customJson);

      if (!parsed.backup && parsed.tabs.length === 0) return;

      event.preventDefault();
      void populateOrCreateFromParsedPayload(parsed);
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [populateOrCreateFromParsedPayload]);

  const folderIdSet = useMemo(
    () => new Set(folders.map((f) => f.id)),
    [folders]
  );

  const folderParentPathMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folders) {
      if (!folder.parent_id) continue;
      const ancestors = getFolderAncestors(folders, folder.id);
      if (ancestors.length > 0) {
        map.set(folder.id, ancestors.map((a) => a.name).join(' / '));
      }
    }
    return map;
  }, [folders]);

  const visibleGroups = useMemo(() => {
    const baseGroups = folders;

    const hasUngroupedLinks = links.some(
      (l) => !l.folder_id || !folderIdSet.has(l.folder_id)
    );

    if (hasUngroupedLinks) {
      const virtualGroup: Folder = {
        id: '__ungrouped__',
        user_id: 'current',
        name: t.board.ungroupedGroupTitle,
        parent_id: null,
        order_index: baseGroups.length,
        color: 'blue',
        collapsed: false,
      };
      return [...baseGroups, virtualGroup];
    }

    return baseGroups;
  }, [folders, links, folderIdSet, t.board.ungroupedGroupTitle]);

  // Preserve per-lane entry references when unrelated lanes mutate so React.memo(LaneColumn) holds.
  const [computeGroupedClusters] = useState(createLaneClusterMemoizer);
  const groupedClusterMap = useMemo(
    () => computeGroupedClusters(visibleGroups, links, folderIdSet),
    [computeGroupedClusters, visibleGroups, links, folderIdSet]
  );

  const effectiveDraggedLinkId = draggedLinkId ?? dndActiveLink?.id ?? null;

  const effectiveLinkDropTarget = useMemo(() => {
    if (linkDropTarget) return linkDropTarget;
    if (
      dndActiveLink &&
      dndOverLinkId &&
      dndActiveLink.id !== dndOverLinkId
    ) {
      return {
        linkId: dndOverLinkId,
        groupId: dndOverFolderId ?? '__ungrouped__',
        position: dndOverPosition,
      };
    }
    return null;
  }, [
    linkDropTarget,
    dndActiveLink,
    dndOverLinkId,
    dndOverFolderId,
    dndOverPosition,
  ]);

  const isFolderDragEvent = useCallback((e: React.DragEvent<HTMLElement>): boolean => {
    if (draggedFolderIdRef.current) return true;
    const types = Array.from(e.dataTransfer?.types ?? []);
    return types.includes('application/x-tabflow-folder-id');
  }, []);

  const isLinkDragEvent = useCallback((e: React.DragEvent<HTMLElement>): boolean => {
    if (draggedLinkIdRef.current || dndActiveLinkRef.current) return true;
    const types = Array.from(e.dataTransfer?.types ?? []);
    return types.includes('application/x-tabflow-link-id');
  }, []);

  const isExternalDragEvent = useCallback(
    (e: React.DragEvent<HTMLElement>): boolean => {
      return !isFolderDragEvent(e) && !isLinkDragEvent(e);
    },
    [isFolderDragEvent, isLinkDragEvent]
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
      setDraggedLinkIdSync(null);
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
      setDraggedLinkIdSync,
      setLinkDropTargetSync,
      setDragOverGroupIdSync,
    ]
  );

  const handleGroupHeaderDragEnd = useCallback(() => {
    setDraggedFolderIdSync(null);
    setFolderDropTargetSync(null);
    setDragOverGroupIdSync(null);
  }, [setDraggedFolderIdSync, setFolderDropTargetSync, setDragOverGroupIdSync]);

  const handleLinkDragEnd = useCallback(() => {
    setDraggedLinkIdSync(null);
    setLinkDropTargetSync(null);
    setDragOverGroupIdSync(null);
  }, [setDraggedLinkIdSync, setLinkDropTargetSync, setDragOverGroupIdSync]);

  const handleDragOverLink = useCallback(
    (
      e: React.DragEvent<HTMLElement>,
      targetLink: LinkItem,
      groupId: string
    ) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (types.includes('application/x-tabflow-folder-id')) return;
      e.preventDefault();
      e.stopPropagation();

      e.dataTransfer.dropEffect =
        e.altKey || e.ctrlKey || e.metaKey ? 'copy' : 'move';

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

      if (draggedLinkIdRef.current === targetLink.id) {
        setLinkDropTargetSync(null);
        return;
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
    [setDragOverGroupIdSync, setLinkDropTargetSync]
  );

  const handleDropOnLink = useCallback(
    async (
      e: React.DragEvent<HTMLElement>,
      targetLink: LinkItem,
      targetGroupId: string
    ) => {
      if (dndActiveLinkRef.current) return;
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (types.includes('application/x-tabflow-folder-id')) return;
      e.preventDefault();
      e.stopPropagation();

      const rect = e.currentTarget.getBoundingClientRect();
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';

      const resolvedTargetFolderId =
        targetGroupId === '__ungrouped__' ? null : targetGroupId;

      const storeState = useLinkStore.getState();
      const matchedLink = findDraggedInternalLink(
        e.dataTransfer,
        storeState.links,
        draggedLinkIdRef.current
      );

      setDraggedLinkIdSync(null);
      setLinkDropTargetSync(null);
      setDragOverGroupIdSync(null);
      setIsExternalBoardDragOver(false);

      if (matchedLink) {
        const movedSourceFolderId = matchedLink.folder_id ?? null;
        const remainingSourceIds = new Set(
          storeState.links
            .filter(
              (item) =>
                item.id !== matchedLink.id &&
                (item.folder_id ?? null) === movedSourceFolderId
            )
            .map((item) => item.id)
        );

        if (e.altKey || e.ctrlKey || e.metaKey) {
          await addLink({
            url: matchedLink.url,
            title: matchedLink.title,
            folder_id:
              resolvedTargetFolderId ?? (storeState.folders[0]?.id ?? null),
            tags: matchedLink.tags?.length ? matchedLink.tags : ['saved-tab'],
            status: LinkStatus.UNREAD,
            target_link_id: targetLink.id,
            position,
          });
        } else {
          await reorderLink(
            matchedLink.id,
            resolvedTargetFolderId,
            targetLink.id,
            position
          );
          if (remainingSourceIds.size > 0) {
            const latestLinks = useLinkStore.getState().links;
            if (
              latestLinks.some(
                (item) =>
                  remainingSourceIds.has(item.id) &&
                  (item.folder_id ?? null) !== movedSourceFolderId
              )
            ) {
              useLinkStore.setState({
                links: latestLinks.map((item) =>
                  remainingSourceIds.has(item.id)
                    ? { ...item, folder_id: movedSourceFolderId }
                    : item
                ),
              });
            }
          }
        }
        return;
      }

      const parsed = await parseTabGroupFromDataTransferAsync(e.dataTransfer);
      if (parsed.backup || parsed.tabs.length > 0) {
        setBookmarkDropAssist(null);
        if (
          parsed.backup ||
          parsed.isFolderPayload ||
          parsed.isGroupPayload ||
          (parsed.groups && parsed.groups.length > 1)
        ) {
          await handleCreateGroupFromParsedPayload(parsed);
          return;
        }
        for (const tab of parsed.tabs) {
          await addLink({
            url: tab.url,
            title: tab.title,
            folder_id:
              resolvedTargetFolderId ?? (storeState.folders[0]?.id ?? null),
            tags: ['saved-tab'],
            status: LinkStatus.UNREAD,
            target_link_id: targetLink.id,
            position,
          });
        }
        return;
      }

      await handleEmptyBookmarkFolderDrop(parsed.groupName, null);
    },
    [
      addLink,
      reorderLink,
      handleCreateGroupFromParsedPayload,
      handleEmptyBookmarkFolderDrop,
      setDraggedLinkIdSync,
      setLinkDropTargetSync,
      setDragOverGroupIdSync,
    ]
  );

  const handleDropOnGroup = useCallback(
    async (e: React.DragEvent<HTMLElement>, targetFolderId: string) => {
      if (dndActiveLinkRef.current) return;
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
      const currentLinksSnapshot = storeState.links;
      const matchedLink = findDraggedInternalLink(
        e.dataTransfer,
        currentLinksSnapshot,
        draggedLinkIdRef.current
      );

      const currentLinkDropTarget = linkDropTargetRef.current;
      const activeTargetForLane =
        currentLinkDropTarget?.groupId === targetFolderId
          ? currentLinkDropTarget
          : null;

      setDraggedLinkIdSync(null);
      setLinkDropTargetSync(null);
      setDragOverGroupIdSync(null);

      if (matchedLink) {
        const movedSourceFolderId = matchedLink.folder_id ?? null;
        const remainingSourceIds = new Set(
          currentLinksSnapshot
            .filter(
              (item) =>
                item.id !== matchedLink.id &&
                (item.folder_id ?? null) === movedSourceFolderId
            )
            .map((item) => item.id)
        );

        if (e.altKey || e.ctrlKey || e.metaKey) {
          await addLink({
            url: matchedLink.url,
            title: matchedLink.title,
            folder_id:
              resolvedTargetFolderId ?? (storeState.folders[0]?.id ?? null),
            tags: matchedLink.tags?.length ? matchedLink.tags : ['saved-tab'],
            status: LinkStatus.UNREAD,
            target_link_id: activeTargetForLane?.linkId ?? null,
            position: activeTargetForLane?.position ?? 'after',
          });
        } else {
          await reorderLink(
            matchedLink.id,
            resolvedTargetFolderId,
            activeTargetForLane?.linkId ?? null,
            activeTargetForLane?.position ?? 'after'
          );
          if (remainingSourceIds.size > 0) {
            const latestLinks = useLinkStore.getState().links;
            if (
              latestLinks.some(
                (item) =>
                  remainingSourceIds.has(item.id) &&
                  (item.folder_id ?? null) !== movedSourceFolderId
              )
            ) {
              useLinkStore.setState({
                links: latestLinks.map((item) =>
                  remainingSourceIds.has(item.id)
                    ? { ...item, folder_id: movedSourceFolderId }
                    : item
                ),
              });
            }
          }
        }
        return;
      }

      const parsed = await parseTabGroupFromDataTransferAsync(e.dataTransfer);
      if (parsed.backup || parsed.tabs.length > 0) {
        setBookmarkDropAssist(null);
        if (
          parsed.backup ||
          parsed.isFolderPayload ||
          parsed.isGroupPayload ||
          (parsed.groups && parsed.groups.length > 1)
        ) {
          await handleCreateGroupFromParsedPayload(parsed);
          return;
        }
        for (const tab of parsed.tabs) {
          await addLink({
            url: tab.url,
            title: tab.title,
            folder_id:
              resolvedTargetFolderId ?? (storeState.folders[0]?.id ?? null),
            tags: ['saved-tab'],
            status: LinkStatus.UNREAD,
            target_link_id: activeTargetForLane?.linkId ?? null,
            position: activeTargetForLane?.position ?? 'after',
          });
        }
        return;
      }

      await handleEmptyBookmarkFolderDrop(
        parsed.groupName,
        resolvedTargetFolderId
      );
    },
    [
      addLink,
      reorderLink,
      reorderFolders,
      handleCreateGroupFromParsedPayload,
      handleEmptyBookmarkFolderDrop,
      setDraggedFolderIdSync,
      setFolderDropTargetSync,
      setDraggedLinkIdSync,
      setLinkDropTargetSync,
      setDragOverGroupIdSync,
    ]
  );

  const handleFocusGroup = useCallback(
    (groupId: string) => {
      if (groupId !== '__ungrouped__') {
        setActiveFolderId(groupId);
      }
    },
    [setActiveFolderId]
  );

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

  const handleToggleColorPicker = useCallback((groupId: string) => {
    if (groupId === '__ungrouped__') return;
    setOpenActionsMenuId(null);
    setOpenColorPickerId((prev) => (prev === groupId ? null : groupId));
  }, []);

  const handleSelectColor = useCallback(
    (groupId: string, color: TabGroupColor) => {
      if (groupId === '__ungrouped__') return;
      void updateFolder(groupId, { color });
      setOpenColorPickerId(null);
    },
    [updateFolder]
  );

  const handleToggleActionsMenu = useCallback((groupId: string) => {
    setOpenColorPickerId(null);
    setOpenActionsMenuId((prev) => (prev === groupId ? null : groupId));
  }, []);

  const handleClosePopovers = useCallback(() => {
    setOpenColorPickerId(null);
    setOpenActionsMenuId(null);
  }, []);

  const handleQuickSaveUrl = useCallback(
    async (url: string, folderId: string) => {
      const created = await addLink({
        url,
        folder_id: folderId === '__ungrouped__' ? null : folderId,
        tags: ['saved-tab'],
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

  const handleDropToCreateNewGroup = async (
    e: React.DragEvent<HTMLElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setIsExternalBoardDragOver(false);

    const sourceFolderId =
      e.dataTransfer.getData('application/x-tabflow-folder-id') ||
      draggedFolderIdRef.current;
    if (sourceFolderId) {
      const lastFolder = folders[folders.length - 1];
      setDraggedFolderIdSync(null);
      setFolderDropTargetSync(null);
      setDragOverGroupIdSync(null);
      if (lastFolder && lastFolder.id !== sourceFolderId) {
        await reorderFolders(sourceFolderId, lastFolder.id, 'after');
      }
      return;
    }

    const matchedLink = findDraggedInternalLink(
      e.dataTransfer,
      links,
      draggedLinkIdRef.current
    );

    setDraggedLinkIdSync(null);
    setLinkDropTargetSync(null);
    setDragOverGroupIdSync(null);

    if (matchedLink) {
      await moveLinkToNewDefaultGroup({
        linkId: matchedLink.id,
        defaultGroupName: t.board.defaultNewGroupName,
        folderCount: folders.length,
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
    if (parsed.backup || parsed.tabs.length > 0) {
      await handleCreateGroupFromParsedPayload(parsed);
      return;
    }

    await handleEmptyBookmarkFolderDrop(parsed.groupName, null);
  };

  const handleDropOnEmptyBoard = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverGroupIdSync(null);
    setLinkDropTargetSync(null);
    setIsExternalBoardDragOver(false);

    const parsed = await parseTabGroupFromDataTransferAsync(e.dataTransfer);
    if (parsed.backup || parsed.tabs.length > 0) {
      await handleCreateGroupFromParsedPayload(parsed);
      return;
    }

    await handleEmptyBookmarkFolderDrop(parsed.groupName, null);
  };

  const handleAssistPasteFromClipboard = async () => {
    try {
      const clipText = await navigator.clipboard.readText();
      if (clipText && clipText.trim()) {
        const isHtml = /<a\b[^>]*href=/i.test(clipText);
        const parsed = parseTabGroupFromTextOrHtml(
          clipText,
          isHtml ? clipText : undefined
        );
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
          win.opener = null;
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
        openAllReturnFocusRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        setPendingOpenAll({ links: validLinks, groupName });
        return;
      }
      executeOpenAllLinks(validLinks);
    },
    [executeOpenAllLinks]
  );

  const handleSelectBottomTab = useCallback(
    (groupId: string) => {
      setActiveFolderId(groupId);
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

  const noticeMessage =
    workspaceNotice?.kind === 'same-website-grouped'
      ? t.board.sameWebsiteGroupedNotice(
          workspaceNotice.sourceLabel,
          workspaceNotice.groupName
        )
      : workspaceNotice?.kind === 'link-deleted'
      ? t.board.linkDeletedNotice(workspaceNotice.linkTitle)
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
    (workspaceNotice.kind === 'same-website-grouped' ||
      workspaceNotice.kind === 'link-restored-fallback' ||
      workspaceNotice.kind === 'bulk-import-summary') &&
    workspaceNotice.folderId
      ? workspaceNotice.folderId
      : null;

  const hasActiveNotice = Boolean(workspaceNotice && noticeMessage);
  const [renderedNotice, setRenderedNotice] = useState<{
    notice: NonNullable<typeof workspaceNotice>;
    message: string;
    viewGroupId: string | null;
  } | null>(null);
  useEffect(() => {
    if (workspaceNotice && noticeMessage) {
      setRenderedNotice({
        notice: workspaceNotice,
        message: noticeMessage,
        viewGroupId: noticeViewGroupId,
      });
    }
  }, [workspaceNotice, noticeMessage, noticeViewGroupId]);
  const noticePresence = useAnimatedPresence(hasActiveNotice, 140);
  const activeNotice =
    hasActiveNotice && workspaceNotice
      ? {
          notice: workspaceNotice,
          message: noticeMessage,
          viewGroupId: noticeViewGroupId,
        }
      : renderedNotice;

  const [renderedOpenAll, setRenderedOpenAll] = useState<{
    links: LinkItem[];
    groupName: string;
  } | null>(null);
  useEffect(() => {
    if (pendingOpenAll) {
      setRenderedOpenAll(pendingOpenAll);
    }
  }, [pendingOpenAll]);
  const openAllModalPresence = useAnimatedPresence(isOpenAllModalOpen, 140);
  const activeOpenAll = pendingOpenAll ?? renderedOpenAll;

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
          ? 'drag-over scale-[0.994] motion-reduce:scale-100'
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
          const currentFolderDropTarget = folderDropTargetRef.current;
          if (sourceFolderId && currentFolderDropTarget) {
            e.preventDefault();
            setDraggedFolderIdSync(null);
            setFolderDropTargetSync(null);
            setDragOverGroupIdSync(null);
            if (sourceFolderId !== currentFolderDropTarget.groupId) {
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
        className={`relative z-10 px-3 pt-3 sm:px-4 sm:pt-4 lg:px-6 lg:pt-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-[calc(5.5rem+env(safe-area-inset-bottom))] flex-1 flex flex-row gap-3 sm:gap-4 lg:gap-5 items-start overflow-x-auto overflow-y-hidden min-h-0 transition-colors duration-150 ease-out ${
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
                    cardDensity === 'compact' ? 'space-y-1' : 'space-y-1.5'
                  }`}
                >
                  <div
                    className={`${
                      cardDensity === 'compact' ? 'h-10' : 'h-14'
                    } rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)]`}
                  />
                  <div
                    className={`${
                      cardDensity === 'compact' ? 'h-10' : 'h-14'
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

        {!isLoading && visibleGroups.length === 0 && !cloudLoadFailed && (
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
                    onClick={onOpenImportModal}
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
          const laneDraggedLinkId =
            effectiveDraggedLinkId &&
            groupCluster?.itemIdSet.has(effectiveDraggedLinkId)
              ? effectiveDraggedLinkId
              : null;
          const laneHighlightedLinkId =
            highlightedLinkId && groupCluster?.itemIdSet.has(highlightedLinkId)
              ? highlightedLinkId
              : null;
          const activeGroupDropLinkId =
            effectiveLinkDropTarget?.groupId === group.id
              ? effectiveLinkDropTarget.linkId
              : null;
          const activeGroupDropPosition =
            effectiveLinkDropTarget?.groupId === group.id
              ? effectiveLinkDropTarget.position
              : null;
          const isDropTarget =
            dragOverGroupId === group.id ||
            (Boolean(dndActiveLink) && dndOverFolderId === group.id);
          const isDraggingThisGroup = draggedFolderId === group.id;
          const reorderPosition =
            folderDropTarget?.groupId === group.id &&
            draggedFolderId !== group.id
              ? folderDropTarget.position
              : null;

          return (
            <LaneColumn
              key={group.id}
              group={group}
              parentPath={folderParentPathMap.get(group.id) ?? null}
              style={style}
              groupLinks={groupLinks}
              groupItemIds={groupItemIds}
              clusteredItems={clusteredItems}
              cardDensity={cardDensity}
              isLoading={isLoading}
              isFocused={activeFolderId === group.id}
              isDropTarget={isDropTarget}
              isDraggingThisGroup={isDraggingThisGroup}
              reorderPosition={reorderPosition}
              isEditingName={editingGroupId === group.id}
              isColorPickerOpen={openColorPickerId === group.id}
              isActionsMenuOpen={openActionsMenuId === group.id}
              laneDraggedLinkId={laneDraggedLinkId}
              laneHighlightedLinkId={laneHighlightedLinkId}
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
              onToggleColorPicker={handleToggleColorPicker}
              onSelectColor={handleSelectColor}
              onToggleActionsMenu={handleToggleActionsMenu}
              onClosePopovers={handleClosePopovers}
              onOpenAddModal={onOpenAddModal}
              onOpenAllInGroup={handleOpenAllInGroup}
              onQuickSaveUrl={handleQuickSaveUrl}
              onUpdateLinkMeta={updateLink}
              onDeleteLink={handleDeleteLink}
              onLinkDragEnd={handleLinkDragEnd}
              onDragOverLink={handleDragOverLink}
              onDropOnLink={handleDropOnLink}
            />
          );
        })}

        {!isLoading && visibleGroups.length > 0 && (
          <section
            ref={setNewGroupDropNodeRef}
            id="tab-group-drop-new"
            data-testid="drop-new-tab-group-zone"
            aria-label={t.board.dropNewGroupTitle}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverGroupIdSync('__new_group_drop__');
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                if (dragOverGroupIdRef.current === '__new_group_drop__') {
                  setDragOverGroupIdSync(null);
                }
              }
            }}
            onDrop={handleDropToCreateNewGroup}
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
                onClick={onOpenImportModal}
                className="mt-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3.5 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.board.emptyBoardImportBtn}</span>
              </button>
            )}
          </section>
        )}
      </div>

      {noticePresence.shouldRender && activeNotice && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-3 sm:px-4 ${
            folders.length > 0
              ? 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
              : 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-[calc(1.25rem+env(safe-area-inset-bottom))]'
          }`}
        >
          <div
            role="status"
            aria-live="polite"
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
              {activeNotice.notice.kind === 'link-deleted' && (
                <button
                  type="button"
                  data-testid="undo-delete-link-btn"
                  title={formattedUndoShortcutHint}
                  onClick={() => {
                    if (
                      noticePresence.isClosing ||
                      activeNotice.notice.kind !== 'link-deleted'
                    ) {
                      return;
                    }
                    void restoreDeletedLink(activeNotice.notice.deletedLink);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 md:px-2.5 touch:px-3 py-1.5 md:py-1 touch:py-1.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-semibold text-[var(--tf-text)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
                >
                  <span>{t.board.undoBtn}</span>
                  <span className="hidden sm:inline font-normal text-[var(--tf-text-muted)]">
                    {formattedUndoShortcutHint}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={clearNotice}
                aria-label={t.board.dismissNoticeAria}
                className="min-w-[44px] min-h-[44px] -my-2 -mr-2 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 touch:-my-2 touch:-mr-2 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {folders.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] sm:bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-3 sm:px-4">
          <nav
            aria-label={t.board.bottomNavAria}
            onWheel={handleBottomNavWheel}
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
                className="md:hidden min-w-[44px] min-h-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-[var(--tf-radius-sm)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium transition-colors duration-150 ease-out tf-press shrink-0"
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
              onClick={() => handleScrollBoardBy(-320)}
              aria-label={t.board.scrollLeftAria}
              title={t.board.scrollLeftTitle}
              className={`${
                onOpenMobileDrawer ? 'hidden md:inline-flex' : 'inline-flex'
              } min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press shrink-0`}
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
                  groupedClusterMap.get(group.id)?.groupLinks.length ?? 0;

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
                    onSelectGroup={handleSelectBottomGroup}
                    onDragOverGroup={handleBottomNavDragOver}
                    onDragLeaveGroup={handleBottomNavDragLeave}
                    onDropOnGroup={handleDropOnGroup}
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
              onClick={() => handleScrollBoardBy(320)}
              aria-label={t.board.scrollRightAria}
              title={t.board.scrollRightTitle}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press shrink-0"
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </nav>
        </div>
      )}

      {openAllModalPresence.shouldRender &&
        activeOpenAll &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role={openAllModalPresence.isClosing ? undefined : 'dialog'}
            aria-modal={openAllModalPresence.isClosing ? undefined : 'true'}
            aria-hidden={openAllModalPresence.isClosing || undefined}
            aria-labelledby="confirm-open-all-title"
            aria-describedby="confirm-open-all-desc"
            data-testid="confirm-open-all-modal"
            data-state={openAllModalPresence.dataState}
            onClick={(e) => {
              if (!openAllModalPresence.isClosing && e.target === e.currentTarget) {
                closeOpenAllModal(true);
              }
            }}
            className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
              openAllModalPresence.isClosing ? 'tf-fade-out' : 'tf-fade-in'
            }`}
          >
            <div
              ref={openAllModalRef}
              onAnimationEnd={openAllModalPresence.handleAnimationEnd}
              className={`w-full max-w-sm rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
                openAllModalPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
              }`}
            >
              <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
                <h2
                  id="confirm-open-all-title"
                  className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
                >
                  <ExternalLink
                    className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{t.board.confirmOpenAllTitle}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => closeOpenAllModal(true)}
                  aria-label={t.sidebar.closeConfirmAria}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p
                  id="confirm-open-all-desc"
                  className="tf-text-body text-[var(--tf-text-secondary)] leading-relaxed"
                >
                  {t.board.confirmOpenAllBody(
                    activeOpenAll.links.length,
                    activeOpenAll.groupName
                  )}
                </p>

                <div className="pt-1 flex items-center justify-end gap-2">
                  <button
                    ref={openAllCancelBtnRef}
                    type="button"
                    onClick={() => closeOpenAllModal(true)}
                    className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 ease-out tf-press"
                  >
                    {t.sidebar.cancel}
                  </button>
                  <button
                    type="button"
                    data-testid="confirm-open-all-submit-btn"
                    onClick={() => {
                      if (openAllModalPresence.isClosing) return;
                      const linksToOpen = activeOpenAll.links;
                      executeOpenAllLinks(linksToOpen);
                      closeOpenAllModal(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] transition-opacity duration-150 ease-out tf-press"
                  >
                    <ExternalLink
                      className="w-4 h-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="tf-tabular">
                      {t.board.confirmOpenAllBtn(activeOpenAll.links.length)}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
