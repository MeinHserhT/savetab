'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';
import {
  CollisionDetection,
  DndContext,
  DragEndEvent,
  DragMoveEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import {
  MotionConfig,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  useVelocity,
} from 'motion/react';
import { Globe, GripVertical, Layers } from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Folder, LinkItem } from '@/lib/types';
import {
  formatFaviconUrl,
  moveLinkToNewDefaultGroup,
} from '@/lib/tab-group-drop';
import { rubberBandToWindow } from '@/lib/rubber-band';

// Module scope keeps the array referentially stable across renders.
const OVERLAY_MODIFIERS = [rubberBandToWindow];

interface WorkspaceDndContextValue {
  activeLink: LinkItem | null;
  activeFolder: Folder | null;
  overFolderId: string | null;
  overLinkId: string | null;
  overPosition: 'before' | 'after';
  isOverNewGroupZone: boolean;
}

const WorkspaceDndContext = createContext<WorkspaceDndContextValue>({
  activeLink: null,
  activeFolder: null,
  overFolderId: null,
  overLinkId: null,
  overPosition: 'after',
  isOverNewGroupZone: false,
});

export function useWorkspaceDnd() {
  return useContext(WorkspaceDndContext);
}

const customCollisionDetection: CollisionDetection = (args) => {
  const activeType = args.active.data.current?.type;
  const activeIdStr = String(args.active.id);
  const containerById = new Map(
    args.droppableContainers.map((container) => [
      String(container.id),
      container,
    ])
  );

  const filterCollisionsForLink = (
    collisions: ReturnType<CollisionDetection>
  ) => {
    const hoveredFolderIds = new Set<string>();
    for (const collision of collisions) {
      const container = containerById.get(String(collision.id));
      const data = container?.data.current;
      if (
        (data?.type === 'folder' ||
          data?.type === 'folder-column' ||
          data?.type === 'sidebar-folder') &&
        data.folderId
      ) {
        hoveredFolderIds.add(String(data.folderId));
      }
    }

    const linkCollisions = collisions.filter((collision) => {
      const cid = String(collision.id);
      if (cid === activeIdStr) return false;
      const container = containerById.get(cid);
      const data = container?.data.current;
      if (data?.type !== 'link') return false;
      if (hoveredFolderIds.size > 0) {
        const linkGroupId = String(
          data.groupId ?? data.link?.folder_id ?? '__ungrouped__'
        );
        return hoveredFolderIds.has(linkGroupId);
      }
      return true;
    });

    if (linkCollisions.length > 0) {
      return linkCollisions;
    }

    const nonSelfCollisions = collisions.filter(
      (collision) => String(collision.id) !== activeIdStr
    );
    if (nonSelfCollisions.length > 0) {
      return nonSelfCollisions;
    }
    return [];
  };

  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 0) {
    if (activeType === 'link') {
      const filtered = filterCollisionsForLink(pointerCollisions);
      if (filtered.length > 0) {
        return filtered;
      }
    } else {
      return pointerCollisions;
    }
  }

  const rectCollisions = rectIntersection(args);
  if (rectCollisions.length > 0) {
    if (activeType === 'link') {
      const filtered = filterCollisionsForLink(rectCollisions);
      if (filtered.length > 0) {
        return filtered;
      }
    } else {
      return rectCollisions;
    }
  }

  const cornerCollisions = closestCorners(args);
  if (activeType === 'link') {
    const nonSelfCorners = cornerCollisions.filter(
      (collision) => String(collision.id) !== activeIdStr
    );
    if (nonSelfCorners.length > 0) {
      return nonSelfCorners;
    }
  }
  return cornerCollisions;
};

export function WorkspaceDndProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const reorderLink = useLinkStore((s) => s.reorderLink);
  const createFolder = useLinkStore((s) => s.createFolder);
  const reorderFolders = useLinkStore((s) => s.reorderFolders);
  const { t } = useLanguageStore();

  const [activeLink, setActiveLink] = useState<LinkItem | null>(null);
  const [activeFolder, setActiveFolder] = useState<Folder | null>(null);
  const [overFolderId, setOverFolderId] = useState<string | null>(null);
  const [overLinkId, setOverLinkId] = useState<string | null>(null);
  const [overPosition, setOverPosition] = useState<'before' | 'after'>('after');
  const [isOverNewGroupZone, setIsOverNewGroupZone] = useState(false);

  // The dragged card leans with horizontal drag velocity (±6°) and springs back
  // upright when the pointer slows. Motion values update without re-rendering.
  const reduceMotion = useReducedMotion();
  const dragX = useMotionValue(0);
  const dragXVelocity = useVelocity(dragX);
  const overlayTilt = useSpring(
    useTransform(dragXVelocity, [-1200, 0, 1200], [-6, 0, 6]),
    { stiffness: 380, damping: 26, mass: 0.6 }
  );

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const resetDragState = () => {
    setActiveLink(null);
    setActiveFolder(null);
    setOverFolderId(null);
    setOverLinkId(null);
    setOverPosition('after');
    setIsOverNewGroupZone(false);
  };

  const handleDragStart = (event: DragStartEvent) => {
    dragX.jump(0);
    overlayTilt.jump(0);
    const data = event.active.data.current;
    if (data?.type === 'link' && data.link) {
      setActiveLink(data.link as LinkItem);
      setActiveFolder(null);
    } else if (
      (data?.type === 'folder-column' || data?.type === 'sidebar-folder') &&
      data.folder
    ) {
      setActiveFolder(data.folder as Folder);
      setActiveLink(null);
    }
  };

  const handleDragMove = (event: DragMoveEvent) => {
    // Keyboard drags move in 25px jumps, which would read as velocity spikes.
    if (reduceMotion || event.activatorEvent instanceof KeyboardEvent) return;
    dragX.set(event.delta.x);
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) {
      setOverFolderId((prev) => (prev === null ? prev : null));
      setOverLinkId((prev) => (prev === null ? prev : null));
      setIsOverNewGroupZone((prev) => (prev === false ? prev : false));
      return;
    }

    const overData = over.data.current;

    if (overData?.type === 'new-group') {
      setIsOverNewGroupZone((prev) => (prev === true ? prev : true));
      setOverFolderId((prev) => (prev === null ? prev : null));
      setOverLinkId((prev) => (prev === null ? prev : null));
      return;
    }

    setIsOverNewGroupZone((prev) => (prev === false ? prev : false));

    if (
      (overData?.type === 'folder' ||
        overData?.type === 'folder-column' ||
        overData?.type === 'sidebar-folder') &&
      overData.folderId
    ) {
      const nextFolderId = String(overData.folderId);
      setOverFolderId((prev) => (prev === nextFolderId ? prev : nextFolderId));
      setOverLinkId((prev) => (prev === null ? prev : null));
      return;
    }

    if (overData?.type === 'link' && overData.link) {
      const targetLink = overData.link as LinkItem;
      const nextFolderId = overData.groupId
        ? String(overData.groupId)
        : (targetLink.folder_id ?? '__ungrouped__');
      setOverLinkId((prev) =>
        prev === targetLink.id ? prev : targetLink.id
      );
      setOverFolderId((prev) =>
        prev === nextFolderId ? prev : nextFolderId
      );

      const activeRect = active.rect.current.translated;
      const overRect = over.rect;
      if (activeRect && overRect) {
        const activeCenterY = activeRect.top + activeRect.height / 2;
        const overCenterY = overRect.top + overRect.height / 2;
        const nextPos: 'before' | 'after' =
          activeCenterY < overCenterY ? 'before' : 'after';
        setOverPosition((prev) => (prev === nextPos ? prev : nextPos));
      }
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    const lastOverFolderId = overFolderId;
    const lastOverLinkId = overLinkId;
    const currentOverPosition = overPosition;
    const lastIsOverNewGroupZone = isOverNewGroupZone;
    resetDragState();

    const activeData = active.data.current;
    const overData = over?.data.current;

    // 1. Folder reordering
    if (
      activeData?.type === 'folder-column' ||
      activeData?.type === 'sidebar-folder'
    ) {
      const sourceFolderId = String(activeData.folderId || '');
      const targetFolderId = String(
        overData?.folderId ||
          (overData?.type === 'link' ? overData?.groupId : '') ||
          lastOverFolderId ||
          ''
      );
      if (
        sourceFolderId &&
        targetFolderId &&
        sourceFolderId !== targetFolderId &&
        sourceFolderId !== '__ungrouped__' &&
        targetFolderId !== '__ungrouped__'
      ) {
        const sourceIdx = folders.findIndex((f) => f.id === sourceFolderId);
        const targetIdx = folders.findIndex((f) => f.id === targetFolderId);
        const pos: 'before' | 'after' =
          sourceIdx !== -1 && targetIdx !== -1 && sourceIdx < targetIdx
            ? 'after'
            : 'before';
        await reorderFolders(sourceFolderId, targetFolderId, pos);
      }
      return;
    }

    // 2. Link Card Drag & Drop
    if (activeData?.type !== 'link') return;
    const activeLinkId = String(active.id);
    const currentLinksSnapshot = useLinkStore.getState().links;
    const draggedLink =
      currentLinksSnapshot.find((item) => item.id === activeLinkId) ??
      links.find((item) => item.id === activeLinkId) ??
      (activeData.link as LinkItem | undefined);
    if (!draggedLink) return;

    const sourceFolderId =
      activeData.groupId && activeData.groupId !== '__ungrouped__'
        ? String(activeData.groupId)
        : (draggedLink.folder_id ?? null);

    // Explicitly partition the source group's remaining tabs (excluding the single moved item)
    const remainingSourceLinkIds = new Set(
      currentLinksSnapshot
        .filter(
          (item) =>
            item.id !== draggedLink.id &&
            (item.folder_id ?? null) === sourceFolderId
        )
        .map((item) => item.id)
    );

    const executeIsolatedLinkMove = async (
      targetFolderId: string | null,
      targetLinkId: string | null,
      position: 'before' | 'after'
    ) => {
      await reorderLink(draggedLink.id, targetFolderId, targetLinkId, position);

      // Post-move invariant guard: ensure remaining source items keep their original sourceFolderId
      if (remainingSourceLinkIds.size > 0) {
        const latestLinks = useLinkStore.getState().links;
        const accidentallyShifted = latestLinks.some(
          (item) =>
            remainingSourceLinkIds.has(item.id) &&
            (item.folder_id ?? null) !== sourceFolderId
        );
        if (accidentallyShifted) {
          useLinkStore.setState({
            links: latestLinks.map((item) =>
              remainingSourceLinkIds.has(item.id)
                ? { ...item, folder_id: sourceFolderId }
                : item
            ),
          });
        }
      }
    };

    // 2a. Dropped onto "Create New Tab Group" zone
    if (overData?.type === 'new-group' || (!over && lastIsOverNewGroupZone)) {
      await moveLinkToNewDefaultGroup({
        linkId: draggedLink.id,
        defaultGroupName: t.board.defaultNewGroupName,
        folderCount: folders.length,
        createFolder,
        reorderLink: (id, targetFolderId, targetLinkId, pos) =>
          executeIsolatedLinkMove(
            targetFolderId,
            targetLinkId ?? null,
            pos ?? 'after'
          ),
        onCreatedGroup: (groupId) =>
          useLinkStore.setState({
            activeFolderId: null,
            newlyCreatedGroupId: groupId,
          }),
      });
      return;
    }

    // 2b. Dropped onto a Folder column, Sidebar folder, or Bottom Nav folder pill
    if (
      (overData?.type === 'folder' ||
        overData?.type === 'folder-column' ||
        overData?.type === 'sidebar-folder') &&
      overData.folderId
    ) {
      const rawFolderId = String(overData.folderId);
      const resolvedFolderId =
        rawFolderId === '__ungrouped__' ? null : rawFolderId;
      await executeIsolatedLinkMove(resolvedFolderId, null, 'after');
      return;
    }

    // 2c. Dropped onto another Link Card
    if (overData?.type === 'link' && overData.link) {
      const targetLink = overData.link as LinkItem;
      const rawGroupId = String(
        overData.groupId ?? targetLink.folder_id ?? '__ungrouped__'
      );
      const resolvedFolderId =
        rawGroupId === '__ungrouped__' ? null : rawGroupId;

      if (draggedLink.id === targetLink.id) {
        if (
          lastOverFolderId &&
          (lastOverFolderId === '__ungrouped__' ? null : lastOverFolderId) !==
            sourceFolderId
        ) {
          const fallbackFolderId =
            lastOverFolderId === '__ungrouped__' ? null : lastOverFolderId;
          await executeIsolatedLinkMove(
            fallbackFolderId,
            lastOverLinkId && lastOverLinkId !== draggedLink.id
              ? lastOverLinkId
              : null,
            currentOverPosition
          );
        }
        return;
      }

      await executeIsolatedLinkMove(
        resolvedFolderId,
        targetLink.id,
        currentOverPosition
      );
      return;
    }

    // 2d. Fallback if over was lost on pointer release right after hovering a target folder/card
    if (lastOverFolderId) {
      const resolvedFolderId =
        lastOverFolderId === '__ungrouped__' ? null : lastOverFolderId;
      const resolvedTargetLinkId =
        lastOverLinkId && lastOverLinkId !== draggedLink.id
          ? lastOverLinkId
          : null;
      await executeIsolatedLinkMove(
        resolvedFolderId,
        resolvedTargetLinkId,
        currentOverPosition
      );
    }
  };

  const activeLinkFolderName = activeLink
    ? folders.find((f) => f.id === activeLink.folder_id)?.name ||
      t.sidebar.allSavedTabs
    : '';

  const contextValue = useMemo<WorkspaceDndContextValue>(
    () => ({
      activeLink,
      activeFolder,
      overFolderId,
      overLinkId,
      overPosition,
      isOverNewGroupZone,
    }),
    [
      activeLink,
      activeFolder,
      overFolderId,
      overLinkId,
      overPosition,
      isOverNewGroupZone,
    ]
  );

  return (
    <MotionConfig reducedMotion="user">
      <WorkspaceDndContext.Provider value={contextValue}>
        <DndContext
          sensors={sensors}
          collisionDetection={customCollisionDetection}
          onDragStart={handleDragStart}
          onDragMove={handleDragMove}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={resetDragState}
        >
          {children}

          <DragOverlay dropAnimation={null} modifiers={OVERLAY_MODIFIERS}>
            {activeLink ? (
              <motion.div
                data-testid="dnd-kit-drag-overlay-card"
                style={{ rotate: reduceMotion ? 0 : overlayTilt }}
                className="w-[244px] rounded-md border-2 border-[var(--tf-accent)] bg-[var(--tf-elevated)] p-2.5 shadow-2xl ring-2 ring-[var(--tf-accent)]/30 pointer-events-none select-none rotate-[1.5deg] scale-[1.02]"
              >
                <div className="flex items-start gap-2 text-[11px]">
                  <GripVertical className="w-3.5 h-3.5 mt-0.5 text-[var(--tf-accent)] shrink-0" />
                  <span className="w-4 h-4 mt-0.5 rounded bg-[var(--tf-surface)] border border-[var(--tf-border)] flex items-center justify-center shrink-0 overflow-hidden">
                    {activeLink.favicon ? (
                      <img
                        src={formatFaviconUrl(activeLink.favicon)}
                        alt=""
                        width={12}
                        height={12}
                        loading="eager"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-3 h-3 object-contain"
                      />
                    ) : (
                      <Globe className="w-2.5 h-2.5 text-[var(--tf-text-muted)]" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[13px] font-medium text-[var(--tf-text)] truncate leading-[1.35]">
                      {activeLink.title}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--tf-text-muted)]">
                      <span className="truncate text-[var(--tf-text-secondary)]">
                        {activeLink.domain}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[11px] font-medium text-[var(--tf-text-secondary)] truncate max-w-[100px]">
                        {activeLinkFolderName}
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : activeFolder ? (
              <div className="px-3 py-2 rounded-lg border-2 border-[var(--tf-accent)] bg-[var(--tf-elevated)] text-xs font-semibold text-[var(--tf-text)] shadow-2xl inline-flex items-center gap-2 pointer-events-none select-none">
                <Layers className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
                <span>{activeFolder.name}</span>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </WorkspaceDndContext.Provider>
    </MotionConfig>
  );
}
