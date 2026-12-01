'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  FolderPlus,
  Globe,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useWorkspaceDnd } from '@/components/WorkspaceDndProvider';
import {
  clusterGroupLinksBySource,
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
  scrollToBoardColumn,
} from '@/lib/tab-group-drop';
import {
  getTabGroupStyles,
  TabGroupStyleEntry,
} from '@/components/kanban/tab-group-styles';
import {
  LaneClusterEntry,
  LaneColumn,
} from '@/components/kanban/LaneColumn';

interface KanbanBoardProps {
  onOpenAddModal: (defaultStatus?: LinkStatus, defaultFolderId?: string) => void;
  onOpenImportModal?: () => void;
}

const EMPTY_LINKS: LinkItem[] = [];
const EMPTY_IDS: string[] = [];
const EMPTY_CLUSTER_ITEMS: LaneClusterEntry['items'] = [];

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
  style,
  count,
  isSelected,
  isNativeDropTarget,
  onSelectGroup,
  onDragOverGroup,
  onDragLeaveGroup,
  onDropOnGroup,
}: {
  group: Folder;
  style: TabGroupStyleEntry;
  count: number;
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

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={() => onSelectGroup(group)}
      onDragOver={(e) => onDragOverGroup(e, group.id)}
      onDragLeave={(e) => onDragLeaveGroup(e, group.id)}
      onDrop={(e) => onDropOnGroup(e, group.id)}
      className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[11px] font-medium tf-press whitespace-nowrap shrink-0 border ${
        isDropTarget
          ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)] scale-[1.02] ring-1 ring-[var(--tf-accent)]'
          : isSelected
          ? `${style.badgeBg} ${style.badgeText}`
          : 'border-transparent text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)]'
      }`}
    >
      <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
      <span className="max-w-[110px] sm:max-w-[140px] truncate">
        {group.name}
      </span>
      <span className="font-mono text-[11px] tabular-nums opacity-75">
        {count}
      </span>
    </button>
  );
});

export function KanbanBoard({
  onOpenAddModal,
  onOpenImportModal,
}: KanbanBoardProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const cardDensity = useLinkStore((s) => s.cardDensity);
  const newlyCreatedGroupId = useLinkStore((s) => s.newlyCreatedGroupId);
  const isImportingGroup = useLinkStore((s) => s.isImportingGroup);
  const isLoading = useLinkStore((s) => s.isLoading);
  const errorMessage = useLinkStore((s) => s.errorMessage);
  const workspaceNotice = useLinkStore((s) => s.workspaceNotice);
  const highlightedLinkId = useLinkStore((s) => s.highlightedLinkId);
  const highlightNonce = useLinkStore((s) => s.highlightNonce);
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const clearNewlyCreatedGroupId = useLinkStore(
    (s) => s.clearNewlyCreatedGroupId
  );
  const clearError = useLinkStore((s) => s.clearError);
  const clearNotice = useLinkStore((s) => s.clearNotice);
  const notifyPopupsBlocked = useLinkStore((s) => s.notifyPopupsBlocked);
  const clearHighlightedLinkId = useLinkStore((s) => s.clearHighlightedLinkId);
  const addLink = useLinkStore((s) => s.addLink);
  const updateLink = useLinkStore((s) => s.updateLink);
  const reorderLink = useLinkStore((s) => s.reorderLink);
  const deleteLink = useLinkStore((s) => s.deleteLink);
  const restoreDeletedLink = useLinkStore((s) => s.restoreDeletedLink);
  const createFolder = useLinkStore((s) => s.createFolder);
  const createFolderWithLinks = useLinkStore((s) => s.createFolderWithLinks);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const reorderFolders = useLinkStore((s) => s.reorderFolders);

  const { mode } = useThemeStore();
  const { t } = useLanguageStore();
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

  // Drag & Drop + Bottom Nav Focus + Inline Group Rename State
  const [draggedLinkId, setDraggedLinkId] = useState<string | null>(null);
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
  const [openColorPickerId, setOpenColorPickerId] = useState<string | null>(null);
  const [openActionsMenuId, setOpenActionsMenuId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [bookmarkDropAssist, setBookmarkDropAssist] = useState<{
    folderId: string;
    folderName: string;
  } | null>(null);
  const [isExternalBoardDragOver, setIsExternalBoardDragOver] = useState(false);

  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const boardBookmarkFileInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (!openColorPickerId && !openActionsMenuId) return;
    const closePopovers = () => {
      setOpenColorPickerId(null);
      setOpenActionsMenuId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePopovers();
    };
    window.addEventListener('click', closePopovers);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', closePopovers);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openColorPickerId, openActionsMenuId]);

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

  // Automatically scroll to, focus, and highlight newly added or jumped-to tabs at their exact board position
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

  // Auto-scroll and focus + select the inline rename input whenever a new Tab Group is created via drop/import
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
      });
    },
    [createFolderWithLinks, t.board.defaultNewGroupName]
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
            name: parsed.groupName.trim().slice(0, 100),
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
      handleCreateGroupFromParsedPayload,
    ]
  );

  // Listen for global Ctrl+V / Cmd+V paste on the board (when not typing in an input/textarea)
  useEffect(() => {
    const handleGlobalPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable ||
            Boolean(target.closest('[role="dialog"]')))) ||
        Boolean(document.querySelector('[role="dialog"]'))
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

      if (parsed.tabs.length === 0) return;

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

  const visibleGroups = useMemo(() => {
    const baseGroups = folders;

    const hasUngroupedLinks = links.some(
      (l) => !l.folder_id || !folderIdSet.has(l.folder_id)
    );

    if (hasUngroupedLinks) {
      const virtualGroup: Folder = {
        id: '__ungrouped__',
        user_id: 'current',
        name: t.sidebar.allSavedTabs,
        parent_id: null,
        order_index: baseGroups.length,
        color: 'blue',
        collapsed: false,
      };
      return [...baseGroups, virtualGroup];
    }

    return baseGroups;
  }, [folders, links, folderIdSet, t.sidebar.allSavedTabs]);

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
      if (parsed.tabs.length > 0) {
        setBookmarkDropAssist(null);
        if (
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
      if (parsed.tabs.length > 0) {
        setBookmarkDropAssist(null);
        if (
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
    editingGroupIdRef.current = groupId;
    setEditingGroupId(groupId);
  }, []);

  const handleCommitGroupName = useCallback(
    (groupId: string, nextName: string) => {
      const trimmed = nextName.trim();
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
    setOpenActionsMenuId(null);
    setOpenColorPickerId((prev) => (prev === groupId ? null : groupId));
  }, []);

  const handleSelectColor = useCallback(
    (groupId: string, color: TabGroupColor) => {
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
        folder_id: folderId,
        tags: ['saved-tab'],
        status: LinkStatus.UNREAD,
      });
      return Boolean(created);
    },
    [addLink]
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

    // If user dragged an existing internal tab card onto "Drop to create new Tab Group"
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
    if (parsed.tabs.length > 0) {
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
    if (parsed.tabs.length > 0) {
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
        if (parsed.tabs.length > 0) {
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
    if (!loaded) return;
    const parsed = parseTabGroupFromTextOrHtml(
      loaded.text,
      loaded.isHtml ? loaded.text : undefined
    );
    if (parsed.tabs.length > 0) {
      await populateOrCreateFromParsedPayload(parsed);
    }
  };

  const handleOpenAllInGroup = useCallback(
    (groupLinks: LinkItem[]) => {
      let blockedCount = 0;
      groupLinks.forEach((l) => {
        const safeUrl = toHttpUrlOrEmpty(l.url);
        if (!safeUrl) return;
        const opened = window.open(safeUrl, '_blank', 'noopener,noreferrer');
        if (!opened) {
          blockedCount += 1;
        }
      });
      if (blockedCount > 0) {
        notifyPopupsBlocked(blockedCount);
      }
    },
    [notifyPopupsBlocked]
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
    boardScrollRef.current?.scrollBy({ left: deltaX, behavior: 'smooth' });
  };

  const handleBoardWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!boardScrollRef.current) return;
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;

    const target = e.target as HTMLElement | null;
    const tabListEl = target?.closest(
      '[data-tab-list-scroll="true"]'
    ) as HTMLElement | null;

    if (tabListEl && tabListEl.scrollHeight > tabListEl.clientHeight) {
      return;
    }

    boardScrollRef.current.scrollLeft += e.deltaY;
  };

  const handleBottomNavWheel = (e: React.WheelEvent<HTMLElement>) => {
    e.stopPropagation();
    const delta =
      Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;

    if (boardScrollRef.current) {
      boardScrollRef.current.scrollLeft += delta;
    }
    if (e.currentTarget.scrollWidth > e.currentTarget.clientWidth) {
      e.currentTarget.scrollLeft += delta;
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
      : workspaceNotice?.kind === 'popups-blocked'
      ? t.board.popupsBlockedNotice(workspaceNotice.blockedCount)
      : '';

  return (
    <motion.div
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
      initial={false}
      animate={{
        scale: isExternalBoardDragOver ? 0.992 : 1,
        boxShadow: isExternalBoardDragOver
          ? mode === 'light'
            ? 'inset 0 0 0 2px rgba(62, 146, 204, 0.5), inset 0 0 42px rgba(62, 146, 204, 0.16), 0 20px 48px -12px rgba(10, 36, 99, 0.2)'
            : 'inset 0 0 0 2px rgba(56, 189, 248, 0.55), inset 0 0 48px rgba(14, 165, 233, 0.2), 0 24px 56px -12px rgba(14, 165, 233, 0.28)'
          : 'inset 0 0 0 0px rgba(0, 0, 0, 0), inset 0 0 0px rgba(0, 0, 0, 0), 0 0px 0px 0px rgba(0, 0, 0, 0)',
      }}
      transition={{
        type: 'spring',
        stiffness: 380,
        damping: 30,
        mass: 0.7,
      }}
      data-testid="kanban-workspace-container"
      data-drag-over={isExternalBoardDragOver ? 'true' : 'false'}
      data-external-drag-active={isExternalBoardDragOver ? 'true' : 'false'}
      className={`relative flex-1 flex flex-col min-w-0 h-full overflow-hidden transition-[background-color,border-color,border-radius] duration-200 origin-center ${
        isExternalBoardDragOver
          ? 'drag-over bg-[var(--tf-accent-soft)]/35 rounded-xl border-2 border-dashed border-[var(--tf-accent)] ring-4 ring-[var(--tf-accent)]/20'
          : 'border-2 border-transparent bg-[var(--tf-canvas)]'
      }`}
    >
      {/* Visual Drop Zone Indicator framing the Kanban board background on external drag */}
      <AnimatePresence>
        {isExternalBoardDragOver && (
          <motion.div
            key="board-drop-zone-indicator"
            aria-hidden="true"
            data-testid="board-drop-zone-indicator"
            initial={{ opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.99 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="pointer-events-none absolute inset-2 sm:inset-3 z-30 rounded-xl border-2 border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]/25 ring-4 ring-[var(--tf-accent)]/15 shadow-[inset_0_0_36px_rgba(56,189,248,0.16)] flex flex-col items-center justify-start pt-3 sm:pt-4 px-3"
          >
            <motion.div
              initial={{ y: -8, opacity: 0, scale: 0.96 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: -6, opacity: 0, scale: 0.96 }}
              transition={{
                type: 'spring',
                stiffness: 420,
                damping: 28,
              }}
              className="flex items-center gap-3 px-4 py-2.5 rounded-xl border border-[var(--tf-accent)] bg-[var(--tf-elevated)]/95 backdrop-blur-md shadow-2xl max-w-xl"
            >
              <div className="w-8 h-8 rounded-lg bg-[var(--tf-accent-soft)] border border-[var(--tf-accent)]/40 flex items-center justify-center text-[var(--tf-accent)] shrink-0">
                <FolderPlus className="w-4 h-4" />
              </div>
              <div className="min-w-0 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-semibold text-[var(--tf-text)] leading-snug">
                    {t.board.boardDropZoneTitle}
                  </p>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] border border-[var(--tf-accent)]/35 whitespace-nowrap">
                    {t.board.boardDropZoneBadge}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--tf-text-secondary)] leading-snug mt-0.5">
                  {t.board.boardDropZoneSubtitle}
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {errorMessage && (
        <div
          role="alert"
          className="mx-3 sm:mx-6 mt-3 sm:mt-4 px-3 py-2 rounded-md bg-rose-500/15 border border-rose-500/40 flex items-center justify-between text-xs text-rose-500 shrink-0"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={clearError}
            aria-label={t.board.dismissErrorAria}
            className="text-rose-500 hover:opacity-80 ml-4"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {workspaceNotice && noticeMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="workspace-notice-banner"
          className={`mx-3 sm:mx-6 mt-3 sm:mt-4 px-3.5 py-2.5 rounded-lg border flex items-center justify-between gap-3 text-xs shrink-0 shadow-sm ${
            mode === 'light'
              ? 'bg-sky-500/15 border-sky-500/60 text-sky-950'
              : 'bg-sky-500/20 border-sky-400/60 text-sky-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-sky-500" />
            <span className="font-semibold leading-snug truncate">{noticeMessage}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {workspaceNotice.kind === 'same-website-grouped' &&
              workspaceNotice.folderId && (
                <button
                  type="button"
                  onClick={() => {
                    if (workspaceNotice.folderId) {
                      handleSelectBottomTab(workspaceNotice.folderId);
                    }
                  }}
                  className="px-2.5 py-1 rounded-md border border-current/40 bg-current/10 hover:bg-current/20 text-[11px] font-semibold transition-colors tf-press whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)]"
                >
                  {t.board.viewGroupBtn}
                </button>
              )}
            {workspaceNotice.kind === 'link-deleted' && (
              <button
                type="button"
                data-testid="undo-delete-link-btn"
                onClick={() => {
                  void restoreDeletedLink(workspaceNotice.deletedLink);
                }}
                className="px-2.5 py-1 rounded-md border border-current/40 bg-current/10 hover:bg-current/20 text-[11px] font-semibold transition-colors tf-press whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)]"
              >
                {t.board.undoBtn}
              </button>
            )}
            <button
              type="button"
              onClick={clearNotice}
              aria-label={t.board.dismissNoticeAria}
              className="hover:opacity-80 tf-press p-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {bookmarkDropAssist && (
        <div
          role="status"
          aria-live="polite"
          data-testid="bookmark-folder-drop-assist-banner"
          className={`mx-3 sm:mx-6 mt-3 sm:mt-4 px-3.5 py-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shrink-0 shadow-sm ${
            mode === 'light'
              ? 'bg-amber-500/15 border-amber-500/60 text-amber-950'
              : 'bg-amber-500/15 border-amber-400/55 text-amber-100'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <FolderPlus className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <div className="space-y-1 min-w-0">
              <p className="font-semibold leading-snug">
                {t.board.bookmarkFolderDropAssistTitle(
                  folders.find((f) => f.id === bookmarkDropAssist.folderId)
                    ?.name || bookmarkDropAssist.folderName
                )}
              </p>
              <p className="text-[11px] opacity-90 leading-relaxed">
                {t.board.bookmarkFolderDropAssistDesc}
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-current/35 bg-current/10 hover:bg-current/20 text-[11px] font-semibold transition-colors tf-press whitespace-nowrap"
            >
              <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
              <span>{t.board.bookmarkFolderDropPasteBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => boardBookmarkFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-current/35 bg-current/10 hover:bg-current/20 text-[11px] font-semibold transition-colors tf-press whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>{t.board.bookmarkFolderDropUploadBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setBookmarkDropAssist(null)}
              aria-label={t.board.dismissNoticeAria}
              className="hover:opacity-80 tf-press p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Swiss Minimalist Board Sub-Toolbar: Group/Tab Counter */}
      <div className="px-3 sm:px-4 lg:px-6 pt-2.5 pb-1.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]/45 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-mono text-[var(--tf-text-muted)] tabular-nums truncate">
            {visibleGroups.length} · {links.length} {t.sidebar.tabUnit}
          </span>
        </div>
      </div>

      {/* Google Chrome Tab Groups Board */}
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
        className={`p-3 sm:p-4 lg:p-6 pb-20 sm:pb-24 flex-1 flex flex-row gap-3 sm:gap-4 lg:gap-5 items-start overflow-x-auto overflow-y-hidden min-h-0 transition-[background-color,box-shadow] duration-150 ${
          isExternalBoardDragOver
            ? 'drag-over bg-[var(--tf-accent-soft)]/25 shadow-[inset_0_0_32px_rgba(56,189,248,0.14)]'
            : ''
        }`}
      >
        {isLoading && visibleGroups.length === 0 && (
          <div
            aria-busy="true"
            aria-label={t.auth.loading}
            className="flex flex-row gap-3 sm:gap-4 lg:gap-5 w-full"
          >
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="w-[272px] sm:w-[292px] shrink-0 rounded-xl border border-[var(--tf-border)] bg-[var(--tf-surface)]/60 p-3 space-y-2.5 animate-pulse"
              >
                <div className="h-5 w-28 rounded bg-[var(--tf-border)]" />
                <div className="h-14 rounded-md bg-[var(--tf-elevated)] border border-[var(--tf-border)]" />
                <div className="h-14 rounded-md bg-[var(--tf-elevated)] border border-[var(--tf-border)]" />
              </div>
            ))}
          </div>
        )}

        {!isLoading && visibleGroups.length === 0 && (
          <div
            data-testid="empty-board-state"
            className={`w-full h-full min-h-[240px] flex items-center justify-center rounded-xl border border-dashed transition-colors p-6 ${
              dragOverGroupId === '__empty_board__'
                ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                : 'border-[var(--tf-border)] bg-[var(--tf-surface)]/40'
            }`}
          >
            <div className="max-w-md text-center space-y-3">
              <div className="mx-auto w-10 h-10 rounded-lg border border-[var(--tf-border)] bg-[var(--tf-elevated)] flex items-center justify-center text-[var(--tf-text-muted)]">
                <Globe className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[var(--tf-text)]">
                  {dragOverGroupId === '__empty_board__'
                    ? t.board.dropNewGroupActive
                    : t.board.emptyBoardTitle}
                </h2>
                <p className="text-xs text-[var(--tf-text-muted)] leading-relaxed">
                  {t.board.emptyBoardSubtext}
                </p>
              </div>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenAddModal(LinkStatus.UNREAD)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.board.emptyBoardAddBtn}</span>
                </button>
                {onOpenImportModal && (
                  <button
                    type="button"
                    onClick={onOpenImportModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] hover:border-[var(--tf-accent)] transition-colors tf-press whitespace-nowrap shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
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
              style={style}
              groupStyles={groupStyles}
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
              onDeleteLink={deleteLink}
              onLinkDragEnd={handleLinkDragEnd}
              onDragOverLink={handleDragOverLink}
              onDropOnLink={handleDropOnLink}
            />
          );
        })}

        {/* Dedicated "Drop to Create New Tab Group" Zone at the end of the Board */}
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
            className={`w-[240px] sm:w-[250px] md:w-[270px] shrink-0 rounded-lg border border-dashed p-4 min-h-[180px] flex flex-col items-center justify-center text-center gap-2.5 transition-[color,background-color,border-color,box-shadow,scale] select-none ${
              dragOverGroupId === '__new_group_drop__' ||
              isDndOverNewGroup ||
              dndIsOverNewGroupZone
                ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] ring-1 ring-[var(--tf-accent)] scale-[1.02]'
                : 'border-[var(--tf-border)] bg-[var(--tf-surface)]/45 hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-surface)]/80'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors ${
                dragOverGroupId === '__new_group_drop__' ||
                isDndOverNewGroup ||
                dndIsOverNewGroupZone
                  ? 'border-[var(--tf-accent)] bg-[var(--tf-elevated)] text-[var(--tf-accent)]'
                  : 'border-[var(--tf-border)] bg-[var(--tf-elevated)] text-[var(--tf-text-secondary)]'
              }`}
            >
              <FolderPlus className="w-4 h-4" />
            </div>

            <div className="space-y-1">
              <h2 className="text-xs font-semibold text-[var(--tf-text)]">
                {isImportingGroup
                  ? t.board.creatingGroupStatus
                  : dragOverGroupId === '__new_group_drop__' ||
                    isDndOverNewGroup ||
                    dndIsOverNewGroupZone
                  ? t.board.dropNewGroupActive
                  : t.board.dropNewGroupTitle}
              </h2>
              <p className="text-[11px] text-[var(--tf-text-muted)] leading-relaxed">
                {t.board.dropNewGroupSubtext}
              </p>
            </div>

            {onOpenImportModal && (
              <button
                type="button"
                onClick={onOpenImportModal}
                className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium border border-[var(--tf-border)] bg-[var(--tf-elevated)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors tf-press whitespace-nowrap shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>{t.board.dropNewGroupPasteHint}</span>
              </button>
            )}
          </section>
        )}
      </div>

      {/* Bottom Tab Selection Row for Quick Navigation */}
      {folders.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 sm:bottom-5 z-20 flex justify-center px-2.5 sm:px-4">
          <nav
            aria-label={t.board.bottomNavAria}
            onWheel={handleBottomNavWheel}
            className="pointer-events-auto flex items-center gap-1 px-1 py-0.5 sm:px-1.5 sm:py-1 rounded-lg border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] backdrop-blur-md shadow-2xl max-w-full overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          >
            <button
              type="button"
              onClick={() => handleScrollBoardBy(-320)}
              aria-label={t.board.scrollLeftAria}
              title={t.board.scrollLeftTitle}
              className="p-1 rounded-md text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] transition-colors tf-press shrink-0"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            {folders.map((group) => {
              const colorKey: TabGroupColor = group.color ?? 'blue';
              const style = groupStyles[colorKey] ?? groupStyles.blue;
              const count =
                groupedClusterMap.get(group.id)?.groupLinks.length ?? 0;

              return (
                <BottomNavFolderButton
                  key={group.id}
                  group={group}
                  style={style}
                  count={count}
                  isSelected={activeFolderId === group.id}
                  isNativeDropTarget={dragOverGroupId === group.id}
                  onSelectGroup={handleSelectBottomGroup}
                  onDragOverGroup={handleBottomNavDragOver}
                  onDragLeaveGroup={handleBottomNavDragLeave}
                  onDropOnGroup={handleDropOnGroup}
                />
              );
            })}

            <button
              type="button"
              onClick={() => handleScrollBoardBy(320)}
              aria-label={t.board.scrollRightAria}
              title={t.board.scrollRightTitle}
              className="p-1 rounded-md text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] transition-colors tf-press shrink-0"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </nav>
        </div>
      )}
    </motion.div>
  );
}
