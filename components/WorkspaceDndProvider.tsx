'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
import { Globe, GripVertical, Layers } from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Folder, LinkItem } from '@/lib/types';
import {
  formatFaviconUrl,
  moveLinkToNewDefaultGroup,
} from '@/lib/tab-group-drop';
import { rubberBandToWindow } from '@/lib/rubber-band';

// Module scope keeps the modifier array referentially stable across renders.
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

function getPointerClientY(
  activatorEvent: Event | null,
  deltaY: number
): number | null {
  if (!activatorEvent) return null;
  if (
    'clientY' in activatorEvent &&
    typeof (activatorEvent as MouseEvent).clientY === 'number'
  ) {
    return (activatorEvent as MouseEvent).clientY + deltaY;
  }
  if ('touches' in activatorEvent) {
    const touchEvent = activatorEvent as TouchEvent;
    const touch = touchEvent.touches[0] ?? touchEvent.changedTouches[0];
    if (touch && typeof touch.clientY === 'number') {
      return touch.clientY + deltaY;
    }
  }
  return null;
}

function computeOverPosition(
  active: DragMoveEvent['active'],
  over: NonNullable<DragMoveEvent['over']>,
  activatorEvent: Event | null,
  deltaY: number
): 'before' | 'after' | null {
  const overRect = over.rect;
  if (!overRect) return null;
  const overCenterY = overRect.top + overRect.height / 2;
  const pointerY = getPointerClientY(activatorEvent, deltaY);
  if (pointerY !== null) {
    return pointerY < overCenterY ? 'before' : 'after';
  }
  const activeRect = active.rect.current.translated;
  if (!activeRect) return null;
  const activeCenterY = activeRect.top + activeRect.height / 2;
  return activeCenterY < overCenterY ? 'before' : 'after';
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

  const prioritizeCollisions = (
    collisions: ReturnType<CollisionDetection>
  ) => {
    if (collisions.length === 0) return [];

    // Floating z-20 bottom lane pills sit visually above board cards and columns.
    const bottomFolderCollisions = collisions.filter((collision) =>
      String(collision.id).startsWith('bottom-folder:')
    );
    if (bottomFolderCollisions.length > 0) {
      return bottomFolderCollisions;
    }

    if (activeType !== 'link') {
      return collisions;
    }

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

    // Releasing on the dragged card's own slot should be a no-op instead of moving it to lane end.
    const selfCollision = collisions.find(
      (collision) => String(collision.id) === activeIdStr
    );
    if (selfCollision) {
      return [selfCollision];
    }

    return collisions;
  };

  // Pointer drags (mouse/touch) require the pointer to be inside a real drop zone so
  // releasing over the header or empty margins cancels cleanly without falling back to closestCorners.
  if (args.pointerCoordinates) {
    return prioritizeCollisions(pointerWithin(args));
  }

  // Keyboard drags have no pointer coordinates; use rect intersection, then closest corners.
  const rectCollisions = prioritizeCollisions(rectIntersection(args));
  if (rectCollisions.length > 0) {
    return rectCollisions;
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
  const reorderLink = useLinkStore((s) => s.reorderLink);
  const createFolder = useLinkStore((s) => s.createFolder);
  const reorderFolders = useLinkStore((s) => s.reorderFolders);
  const t = useLanguageStore((s) => s.t);

  const [activeLink, setActiveLink] = useState<LinkItem | null>(null);
  const [activeFolder, setActiveFolder] = useState<Folder | null>(null);
  const [overFolderId, setOverFolderId] = useState<string | null>(null);
  const [overLinkId, setOverLinkId] = useState<string | null>(null);
  const [overPosition, setOverPosition] = useState<'before' | 'after'>('after');
  const [isOverNewGroupZone, setIsOverNewGroupZone] = useState(false);

  const overPositionRef = useRef<'before' | 'after'>('after');

  const activeLinkFolderName = useLinkStore((s) => {
    if (!activeLink) return '';
    return (
      s.folders.find((f) => f.id === activeLink.folder_id)?.name ?? ''
    );
  });

  // Lean the dragged card with horizontal velocity (±6 deg) via rAF without React re-renders.
  const overlayCardRef = useRef<HTMLDivElement | null>(null);
  const tiltStateRef = useRef({
    lastX: 0,
    lastTime: 0,
    currentDeg: 0,
    targetDeg: 0,
    rafId: 0,
  });

  const stopTiltAnimation = useCallback(() => {
    const state = tiltStateRef.current;
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
    state.currentDeg = 0;
    state.targetDeg = 0;
    if (overlayCardRef.current) {
      overlayCardRef.current.style.rotate = '0deg';
    }
  }, []);

  useEffect(() => stopTiltAnimation, [stopTiltAnimation]);

  const scheduleTiltFrame = useCallback(() => {
    const state = tiltStateRef.current;
    if (state.rafId) return;
    const step = () => {
      state.rafId = 0;
      const now = performance.now();
      // Gently decay target tilt back to 0 when the pointer pauses.
      if (now - state.lastTime > 48) {
        state.targetDeg *= 0.72;
        if (Math.abs(state.targetDeg) < 0.05) state.targetDeg = 0;
      }
      state.currentDeg += (state.targetDeg - state.currentDeg) * 0.24;
      if (Math.abs(state.currentDeg) < 0.04 && state.targetDeg === 0) {
        state.currentDeg = 0;
        if (overlayCardRef.current) {
          overlayCardRef.current.style.rotate = '0deg';
        }
        return;
      }
      if (overlayCardRef.current) {
        overlayCardRef.current.style.rotate = `${state.currentDeg.toFixed(2)}deg`;
      }
      state.rafId = requestAnimationFrame(step);
    };
    state.rafId = requestAnimationFrame(step);
  }, []);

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

  const resetDragState = useCallback(() => {
    stopTiltAnimation();
    overPositionRef.current = 'after';
    setActiveLink(null);
    setActiveFolder(null);
    setOverFolderId(null);
    setOverLinkId(null);
    setOverPosition('after');
    setIsOverNewGroupZone(false);
  }, [stopTiltAnimation]);

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      stopTiltAnimation();
      tiltStateRef.current.lastX = 0;
      tiltStateRef.current.lastTime = performance.now();
      overPositionRef.current = 'after';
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
    },
    [stopTiltAnimation]
  );

  const handleDragMove = useCallback(
    (event: DragMoveEvent) => {
      // Keyboard drags move in 25px jumps, which would read as velocity spikes.
      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduceMotion && !(event.activatorEvent instanceof KeyboardEvent)) {
        const now = performance.now();
        const state = tiltStateRef.current;
        const dt = Math.max(now - state.lastTime, 8);
        const vx = ((event.delta.x - state.lastX) / dt) * 1000;
        state.lastX = event.delta.x;
        state.lastTime = now;
        state.targetDeg = Math.max(-6, Math.min(6, (vx / 1200) * 6));
        scheduleTiltFrame();
      }

      const { active, over } = event;
      if (!over) return;
      const overData = over.data.current;
      if (overData?.type === 'link' && overData.link) {
        const nextPos = computeOverPosition(
          active,
          over,
          event.activatorEvent,
          event.delta.y
        );
        if (nextPos && nextPos !== overPositionRef.current) {
          overPositionRef.current = nextPos;
          setOverPosition(nextPos);
        }
      }
    },
    [scheduleTiltFrame]
  );

  const handleDragOver = useCallback((event: DragOverEvent) => {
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

      const nextPos = computeOverPosition(
        active,
        over,
        event.activatorEvent,
        event.delta.y
      );
      if (nextPos && nextPos !== overPositionRef.current) {
        overPositionRef.current = nextPos;
        setOverPosition(nextPos);
      }
    }
  }, []);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      const { active, over } = event;
      const currentOverPosition = overPositionRef.current;
      resetDragState();

      if (!over) {
        return;
      }

      const activeData = active.data.current;
      const overData = over.data.current;
      const storeState = useLinkStore.getState();

      if (
        activeData?.type === 'folder-column' ||
        activeData?.type === 'sidebar-folder'
      ) {
        const sourceFolderId = String(activeData.folderId || '');
        const targetFolderId = String(
          overData?.folderId ||
            (overData?.type === 'link' ? overData?.groupId : '') ||
            ''
        );
        if (
          sourceFolderId &&
          targetFolderId &&
          sourceFolderId !== targetFolderId &&
          sourceFolderId !== '__ungrouped__' &&
          targetFolderId !== '__ungrouped__'
        ) {
          const currentFolders = storeState.folders;
          const sourceIdx = currentFolders.findIndex(
            (f) => f.id === sourceFolderId
          );
          const targetIdx = currentFolders.findIndex(
            (f) => f.id === targetFolderId
          );
          if (sourceIdx === -1 || targetIdx === -1) return;
          if (
            activeData.type === 'sidebar-folder' &&
            (currentFolders[sourceIdx].parent_id ?? null) !==
              (currentFolders[targetIdx].parent_id ?? null)
          ) {
            return;
          }
          const pos: 'before' | 'after' =
            sourceIdx < targetIdx ? 'after' : 'before';
          await reorderFolders(sourceFolderId, targetFolderId, pos);
        }
        return;
      }

      if (activeData?.type !== 'link') return;
      const activeLinkId = String(active.id);
      const currentLinksSnapshot = storeState.links;
      const draggedLink =
        currentLinksSnapshot.find((item) => item.id === activeLinkId) ??
        (activeData.link as LinkItem | undefined);
      if (!draggedLink) return;

      const sourceFolderId =
        activeData.groupId && activeData.groupId !== '__ungrouped__'
          ? String(activeData.groupId)
          : (draggedLink.folder_id ?? null);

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

        // Post-move invariant: remaining source items must keep their original sourceFolderId.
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

      if (overData?.type === 'new-group') {
        await moveLinkToNewDefaultGroup({
          linkId: draggedLink.id,
          defaultGroupName: t.board.defaultNewGroupName,
          folderCount: storeState.folders.length,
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

      if (overData?.type === 'link' && overData.link) {
        const targetLink = overData.link as LinkItem;
        if (draggedLink.id === targetLink.id) {
          return;
        }
        const rawGroupId = String(
          overData.groupId ?? targetLink.folder_id ?? '__ungrouped__'
        );
        const resolvedFolderId =
          rawGroupId === '__ungrouped__' ? null : rawGroupId;
        const finalPosition =
          computeOverPosition(
            active,
            over,
            event.activatorEvent,
            event.delta.y
          ) ?? currentOverPosition;

        await executeIsolatedLinkMove(
          resolvedFolderId,
          targetLink.id,
          finalPosition
        );
      }
    },
    [
      resetDragState,
      reorderFolders,
      reorderLink,
      createFolder,
      t.board.defaultNewGroupName,
    ]
  );

  const resolvedActiveFolderLabel =
    activeLinkFolderName || t.board.ungroupedGroupTitle;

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
            <div
              ref={overlayCardRef}
              data-testid="dnd-kit-drag-overlay-card"
              className="w-[260px] rounded-[var(--tf-radius-md)] border border-[var(--tf-accent)] bg-[var(--tf-elevated)] p-3 tf-popover pointer-events-none select-none"
            >
              <div className="flex items-start gap-2.5">
                <GripVertical
                  className="w-4 h-4 mt-0.5 text-[var(--tf-accent)] shrink-0"
                  aria-hidden="true"
                />
                <span className="w-4 h-4 mt-0.5 flex items-center justify-center shrink-0">
                  {activeLink.favicon ? (
                    <img
                      src={formatFaviconUrl(activeLink.favicon)}
                      alt=""
                      width={16}
                      height={16}
                      loading="eager"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-4 h-4 object-contain"
                    />
                  ) : (
                    <Globe
                      className="w-3.5 h-3.5 text-[var(--tf-text-muted)]"
                      aria-hidden="true"
                    />
                  )}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[13px] leading-[1.35] font-medium text-[var(--tf-text)] truncate">
                    {activeLink.title}
                  </p>
                  <p className="flex items-center gap-1.5 text-[12px] leading-[1.35] text-[var(--tf-text-muted)] truncate">
                    <span className="truncate text-[var(--tf-text-secondary)]">
                      {activeLink.domain}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">
                      {resolvedActiveFolderLabel}
                    </span>
                  </p>
                </div>
              </div>
            </div>
          ) : activeFolder ? (
            <div className="px-3.5 py-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-accent)] bg-[var(--tf-elevated)] tf-text-sm font-semibold text-[var(--tf-text)] tf-popover inline-flex items-center gap-2 pointer-events-none select-none">
              <Layers
                className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                aria-hidden="true"
              />
              <span>{activeFolder.name}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </WorkspaceDndContext.Provider>
  );
}
