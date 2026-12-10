'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Active,
  Announcements,
  CollisionDetection,
  DndContext,
  DragEndEvent,
  DragMoveEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  DropAnimation,
  KeyboardCode,
  KeyboardCoordinateGetter,
  KeyboardSensor,
  MouseSensor,
  Over,
  ScreenReaderInstructions,
  TouchSensor,
  closestCorners,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { Folder as FolderIcon, Globe, GripVertical } from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Folder, LinkItem } from '@/lib/types';
import { getFaviconCandidates } from '@/lib/tab-ui-helpers';
import { rubberBandToWindow } from '@/lib/rubber-band';

// Module scope keeps the modifier array referentially stable across renders.
const OVERLAY_MODIFIERS = [rubberBandToWindow];

const ARROW_KEY_CODES = new Set<string>([
  KeyboardCode.Down,
  KeyboardCode.Up,
  KeyboardCode.Left,
  KeyboardCode.Right,
]);

interface KeyboardNavTarget {
  activeId: string;
  overId: string;
  folderId: string;
  position: 'before' | 'after' | 'self' | 'folder';
  slotIndex: number;
}

interface WorkspaceDndActiveContextValue {
  activeLink: LinkItem | null;
  activeFolder: Folder | null;
}

interface WorkspaceDndContextValue {
  activeLink: LinkItem | null;
  activeFolder: Folder | null;
  overFolderId: string | null;
  overNewGroupId: string | null;
}

interface WorkspaceDndLinkTargetContextValue {
  overLinkId: string | null;
  overPosition: 'before' | 'after';
}

interface WorkspaceDndHoverSnapshot {
  activeLinkId: string | null;
  overFolderId: string | null;
  overLinkId: string | null;
  overPosition: 'before' | 'after';
}

interface WorkspaceDndHoverStore {
  getSnapshot: () => WorkspaceDndHoverSnapshot;
  subscribe: (listener: () => void) => () => void;
}

const DEFAULT_HOVER_SNAPSHOT: WorkspaceDndHoverSnapshot = {
  activeLinkId: null,
  overFolderId: null,
  overLinkId: null,
  overPosition: 'after',
};

const NOOP_HOVER_STORE: WorkspaceDndHoverStore = {
  getSnapshot: () => DEFAULT_HOVER_SNAPSHOT,
  subscribe: () => () => {},
};

const WorkspaceDndActiveContext = createContext<WorkspaceDndActiveContextValue>({
  activeLink: null,
  activeFolder: null,
});

const WorkspaceDndContext = createContext<WorkspaceDndContextValue>({
  activeLink: null,
  activeFolder: null,
  overFolderId: null,
  overNewGroupId: null,
});

const WorkspaceDndLinkTargetContext =
  createContext<WorkspaceDndLinkTargetContextValue>({
    overLinkId: null,
    overPosition: 'after',
  });

const WorkspaceDndHoverStoreContext =
  createContext<WorkspaceDndHoverStore>(NOOP_HOVER_STORE);

export function useWorkspaceDndActive(): {
  activeLink: LinkItem | null;
  activeFolder: Folder | null;
} {
  return useContext(WorkspaceDndActiveContext);
}

export function useWorkspaceDnd() {
  return useContext(WorkspaceDndContext);
}

export function useWorkspaceDndLinkTarget() {
  return useContext(WorkspaceDndLinkTargetContext);
}

/** Subscribes a single lane to whether an active link drag is currently hovering it. */
export function useWorkspaceDndIsOverFolder(folderId: string): boolean {
  const store = useContext(WorkspaceDndHoverStoreContext);
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const snap = store.getSnapshot();
      return Boolean(snap.activeLinkId) && snap.overFolderId === folderId;
    },
    () => false
  );
}

/** Subscribes a single lane to whether a specific link card inside it is the active drop target. */
export function useWorkspaceDndHasOverLinkInFolder(folderId: string): boolean {
  const store = useContext(WorkspaceDndHoverStoreContext);
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const snap = store.getSnapshot();
      return (
        Boolean(snap.activeLinkId) &&
        Boolean(snap.overLinkId) &&
        snap.activeLinkId !== snap.overLinkId &&
        snap.overFolderId === folderId
      );
    },
    () => false
  );
}

/** Subscribes a single TabCard to its own drop indicator position without re-rendering siblings. */
export function useWorkspaceDndLinkDropPosition(
  linkId: string
): 'before' | 'after' | null {
  const store = useContext(WorkspaceDndHoverStoreContext);
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const snap = store.getSnapshot();
      if (
        snap.activeLinkId &&
        snap.activeLinkId !== linkId &&
        snap.overLinkId === linkId
      ) {
        return snap.overPosition;
      }
      return null;
    },
    () => null
  );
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

function isBoardLinkKeyboardDroppable(
  idStr: string,
  data: Record<string, unknown> | undefined
): boolean {
  if (data?.type === 'link') return true;
  if (idStr.startsWith('folder-col:') && data?.type === 'folder') return true;
  if (idStr === 'new-group-drop-zone' && data?.type === 'new-group') return true;
  return false;
}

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
  const [overlayFaviconStage, setOverlayFaviconStage] = useState(0);
  const [activeFolder, setActiveFolder] = useState<Folder | null>(null);
  const [overFolderId, setOverFolderId] = useState<string | null>(null);
  const [overLinkId, setOverLinkId] = useState<string | null>(null);
  const [overPosition, setOverPosition] = useState<'before' | 'after'>('after');
  const [overNewGroupId, setOverNewGroupId] = useState<string | null>(null);
  const prefersReducedMotionRef = useRef(false);

  const activeLinkFaviconCandidates = useMemo(
    () =>
      activeLink
        ? getFaviconCandidates(
            activeLink.favicon,
            activeLink.domain,
            activeLink.url
          )
        : [],
    [activeLink]
  );
  const activeOverlayFaviconUrl =
    activeLinkFaviconCandidates[overlayFaviconStage] ?? '';

  useEffect(() => {
    setOverlayFaviconStage(0);
  }, [activeLink?.id, activeLink?.favicon]);

  const overPositionRef = useRef<'before' | 'after'>('after');
  const keyboardTargetRef = useRef<KeyboardNavTarget | null>(null);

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

  const customCollisionDetection = useCallback<CollisionDetection>((args) => {
    const activeType = args.active.data.current?.type;
    const activeIdStr = String(args.active.id);
    const containerById = new Map(
      args.droppableContainers.map((container) => [
        String(container.id),
        container,
      ])
    );

    const prioritizeCollisions = (
      collisions: ReturnType<CollisionDetection>,
      includeBottomBar: boolean
    ) => {
      if (collisions.length === 0) return [];

      // Floating z-20 bottom lane pills sit visually above board cards and columns for pointer drags.
      if (includeBottomBar) {
        const bottomFolderCollisions = collisions.filter((collision) =>
          String(collision.id).startsWith('bottom-folder:')
        );
        if (bottomFolderCollisions.length > 0) {
          return bottomFolderCollisions;
        }
      }

      if (activeType !== 'link') {
        return collisions;
      }

      const hoveredFolderIds = new Set<string>();
      for (const collision of collisions) {
        const container = containerById.get(String(collision.id));
        const data = container?.data.current;
        if (
          (data?.type === 'folder' || data?.type === 'sidebar-folder') &&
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
      return prioritizeCollisions(pointerWithin(args), true);
    }

    // Keyboard drags use the explicit slot target set by workspaceKeyboardCoordinates when available.
    const kbTarget = keyboardTargetRef.current;
    if (kbTarget && kbTarget.activeId === activeIdStr) {
      const targetContainer = containerById.get(kbTarget.overId);
      if (targetContainer && !targetContainer.disabled) {
        return [
          {
            id: targetContainer.id,
            data: { droppableContainer: targetContainer, value: 0 },
          },
        ];
      }
    }

    // Fallback for initial Space pickup before any arrow key press: scope containers
    // strictly to the active item's surface so board cards never collide with sidebar or bottom nav.
    const scopedContainers = args.droppableContainers.filter((container) => {
      const cid = String(container.id);
      const data = container.data.current as Record<string, unknown> | undefined;
      if (activeType === 'link') {
        return isBoardLinkKeyboardDroppable(cid, data);
      }
      if (activeType === 'sidebar-folder') {
        return data?.type === 'sidebar-folder';
      }
      return true;
    });
    const scopedArgs = {
      ...args,
      droppableContainers: scopedContainers,
    };

    const rectCollisions = prioritizeCollisions(
      rectIntersection(scopedArgs),
      false
    );
    if (rectCollisions.length > 0) {
      return rectCollisions;
    }

    const cornerCollisions = closestCorners(scopedArgs);
    if (activeType === 'link') {
      const nonSelfCorners = cornerCollisions.filter(
        (collision) => String(collision.id) !== activeIdStr
      );
      if (nonSelfCorners.length > 0) {
        return nonSelfCorners;
      }
    }
    return cornerCollisions;
  }, []);

  const workspaceKeyboardCoordinates = useCallback<KeyboardCoordinateGetter>(
    (event, { context }) => {
      if (!ARROW_KEY_CODES.has(event.code)) {
        return undefined;
      }

      const { active, collisionRect, droppableRects, droppableContainers } =
        context;
      if (!active || !collisionRect) {
        return undefined;
      }

      event.preventDefault();
      const activeIdStr = String(active.id);
      const activeData = active.data.current;
      const enabledContainers = droppableContainers
        .getEnabled()
        .filter((entry) => entry && !entry.disabled);

      // Sidebar folder reordering via keyboard: step strictly among sibling sidebar rows.
      if (activeData?.type === 'sidebar-folder') {
        if (
          event.code === KeyboardCode.Left ||
          event.code === KeyboardCode.Right
        ) {
          return undefined;
        }
        const activeFolderObj = activeData.folder as Folder | undefined;
        const activeParentId = activeFolderObj?.parent_id ?? null;
        const siblingRows = enabledContainers
          .filter((entry) => {
            const data = entry.data.current;
            if (data?.type !== 'sidebar-folder') return false;
            const folderObj = data.folder as Folder | undefined;
            return (folderObj?.parent_id ?? null) === activeParentId;
          })
          .map((entry) => ({
            entry,
            rect: droppableRects.get(entry.id),
          }))
          .filter(
            (
              item
            ): item is {
              entry: (typeof enabledContainers)[number];
              rect: NonNullable<ReturnType<typeof droppableRects.get>>;
            } => Boolean(item.rect)
          )
          .sort((a, b) => a.rect.top - b.rect.top);

        if (siblingRows.length === 0) return undefined;

        const currentTargetId =
          keyboardTargetRef.current?.activeId === activeIdStr
            ? keyboardTargetRef.current.overId
            : activeIdStr;
        const currentIdx = Math.max(
          0,
          siblingRows.findIndex(
            (row) => String(row.entry.id) === currentTargetId
          )
        );
        const delta = event.code === KeyboardCode.Down ? 1 : -1;
        const nextIdx = Math.max(
          0,
          Math.min(siblingRows.length - 1, currentIdx + delta)
        );
        if (nextIdx === currentIdx && keyboardTargetRef.current?.activeId === activeIdStr) {
          return undefined;
        }
        const nextRow = siblingRows[nextIdx];
        const nextFolderId = String(nextRow.entry.data.current?.folderId ?? '');
        keyboardTargetRef.current = {
          activeId: activeIdStr,
          overId: String(nextRow.entry.id),
          folderId: nextFolderId,
          position: String(nextRow.entry.id) === activeIdStr ? 'self' : 'folder',
          slotIndex: nextIdx,
        };
        const targetNode = nextRow.entry.node.current;
        if (targetNode) {
          requestAnimationFrame(() => {
            targetNode.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          });
        }
        return {
          x: nextRow.rect.left,
          y: nextRow.rect.top,
        };
      }

      if (activeData?.type !== 'link') {
        return undefined;
      }

      // Build ordered board columns (left-to-right) and their cards (top-to-bottom),
      // excluding sidebar rows and bottom nav pills so arrow keys never leak off the board.
      interface BoardCardSlot {
        id: string;
        rect: NonNullable<ReturnType<typeof droppableRects.get>>;
        node: HTMLElement | null;
      }
      interface BoardLaneSlot {
        folderId: string;
        columnDroppableId: string;
        columnRect: NonNullable<ReturnType<typeof droppableRects.get>>;
        columnNode: HTMLElement | null;
        cards: BoardCardSlot[];
        isNewGroup: boolean;
      }

      const laneByFolderId = new Map<string, BoardLaneSlot>();
      let newGroupColumn: BoardLaneSlot | null = null;

      for (const entry of enabledContainers) {
        const cid = String(entry.id);
        const data = entry.data.current;
        const rect = droppableRects.get(entry.id);
        if (!rect) continue;

        if (cid.startsWith('folder-col:') && data?.type === 'folder' && data.folderId) {
          const folderId = String(data.folderId);
          laneByFolderId.set(folderId, {
            folderId,
            columnDroppableId: cid,
            columnRect: rect,
            columnNode: entry.node.current,
            cards: [],
            isNewGroup: false,
          });
        } else if (cid === 'new-group-drop-zone' && data?.type === 'new-group') {
          newGroupColumn = {
            folderId: '__new_group__',
            columnDroppableId: cid,
            columnRect: rect,
            columnNode: entry.node.current,
            cards: [],
            isNewGroup: true,
          };
        }
      }

      for (const entry of enabledContainers) {
        const data = entry.data.current;
        if (data?.type !== 'link') continue;
        const rect = droppableRects.get(entry.id);
        if (!rect) continue;
        const cardFolderId = String(
          data.groupId ?? data.link?.folder_id ?? '__ungrouped__'
        );
        const lane = laneByFolderId.get(cardFolderId);
        if (lane) {
          lane.cards.push({
            id: String(entry.id),
            rect,
            node: entry.node.current,
          });
        }
      }

      const lanes = Array.from(laneByFolderId.values()).sort(
        (a, b) => a.columnRect.left - b.columnRect.left
      );
      for (const lane of lanes) {
        lane.cards.sort((a, b) => a.rect.top - b.rect.top);
      }
      if (newGroupColumn) {
        lanes.push(newGroupColumn);
      }

      if (lanes.length === 0) {
        return undefined;
      }

      const sourceLaneIndex = lanes.findIndex((lane) =>
        lane.cards.some((card) => card.id === activeIdStr)
      );
      if (sourceLaneIndex === -1) {
        return undefined;
      }
      const sourceCardIndex = lanes[sourceLaneIndex].cards.findIndex(
        (card) => card.id === activeIdStr
      );

      let currentLaneIndex = sourceLaneIndex;
      let currentSlotIndex = sourceCardIndex;

      if (keyboardTargetRef.current?.activeId === activeIdStr) {
        const trackedLaneIdx = lanes.findIndex(
          (lane) => lane.folderId === keyboardTargetRef.current?.folderId
        );
        if (trackedLaneIdx !== -1) {
          currentLaneIndex = trackedLaneIdx;
          currentSlotIndex = keyboardTargetRef.current.slotIndex;
        }
      }

      let nextLaneIndex = currentLaneIndex;
      let nextSlotIndex = currentSlotIndex;

      const currentLane = lanes[currentLaneIndex];
      const isCurrentSourceLane = currentLaneIndex === sourceLaneIndex;

      if (event.code === KeyboardCode.Down) {
        if (!currentLane.isNewGroup && currentLane.cards.length > 0) {
          const maxSlot = isCurrentSourceLane
            ? currentLane.cards.length - 1
            : currentLane.cards.length;
          nextSlotIndex = Math.min(maxSlot, currentSlotIndex + 1);
        }
      } else if (event.code === KeyboardCode.Up) {
        if (!currentLane.isNewGroup && currentLane.cards.length > 0) {
          nextSlotIndex = Math.max(0, currentSlotIndex - 1);
        }
      } else if (event.code === KeyboardCode.Right) {
        nextLaneIndex = Math.min(lanes.length - 1, currentLaneIndex + 1);
        if (nextLaneIndex !== currentLaneIndex) {
          const destLane = lanes[nextLaneIndex];
          if (destLane.isNewGroup || destLane.cards.length === 0) {
            nextSlotIndex = 0;
          } else if (nextLaneIndex === sourceLaneIndex) {
            nextSlotIndex = Math.min(destLane.cards.length - 1, currentSlotIndex);
          } else {
            nextSlotIndex = Math.min(destLane.cards.length, currentSlotIndex);
          }
        }
      } else if (event.code === KeyboardCode.Left) {
        nextLaneIndex = Math.max(0, currentLaneIndex - 1);
        if (nextLaneIndex !== currentLaneIndex) {
          const destLane = lanes[nextLaneIndex];
          if (destLane.isNewGroup || destLane.cards.length === 0) {
            nextSlotIndex = 0;
          } else if (nextLaneIndex === sourceLaneIndex) {
            nextSlotIndex = Math.min(destLane.cards.length - 1, currentSlotIndex);
          } else {
            nextSlotIndex = Math.min(destLane.cards.length, currentSlotIndex);
          }
        }
      }

      if (
        nextLaneIndex === currentLaneIndex &&
        nextSlotIndex === currentSlotIndex &&
        keyboardTargetRef.current?.activeId === activeIdStr
      ) {
        return undefined;
      }

      const targetLane = lanes[nextLaneIndex];
      let overId: string;
      let position: KeyboardNavTarget['position'];
      let targetRect: NonNullable<ReturnType<typeof droppableRects.get>>;
      let targetNode: HTMLElement | null;

      if (targetLane.isNewGroup || targetLane.cards.length === 0) {
        overId = targetLane.columnDroppableId;
        position = 'folder';
        targetRect = targetLane.columnRect;
        targetNode = targetLane.columnNode;
      } else if (nextLaneIndex === sourceLaneIndex) {
        if (nextSlotIndex === sourceCardIndex) {
          const selfCard = targetLane.cards[sourceCardIndex];
          overId = selfCard.id;
          position = 'self';
          targetRect = selfCard.rect;
          targetNode = selfCard.node;
        } else if (nextSlotIndex > sourceCardIndex) {
          const card = targetLane.cards[nextSlotIndex];
          overId = card.id;
          position = 'after';
          targetRect = card.rect;
          targetNode = card.node;
        } else {
          const card = targetLane.cards[nextSlotIndex];
          overId = card.id;
          position = 'before';
          targetRect = card.rect;
          targetNode = card.node;
        }
      } else if (nextSlotIndex < targetLane.cards.length) {
        const card = targetLane.cards[nextSlotIndex];
        overId = card.id;
        position = 'before';
        targetRect = card.rect;
        targetNode = card.node;
      } else {
        const lastCard = targetLane.cards[targetLane.cards.length - 1];
        overId = lastCard.id;
        position = 'after';
        targetRect = lastCard.rect;
        targetNode = lastCard.node;
      }

      keyboardTargetRef.current = {
        activeId: activeIdStr,
        overId,
        folderId: targetLane.folderId,
        position,
        slotIndex: nextSlotIndex,
      };

      if (targetNode) {
        requestAnimationFrame(() => {
          targetNode?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
      }

      // Place translated active center explicitly above/below target center for visual overlay
      // alignment and consistent before/after indicators. Keep orthogonal delta >= 0.5px so
      // dnd-kit KeyboardSensor never short-circuits handleMove when auto-scrolling.
      let nextX = targetRect.left;
      let nextY = targetRect.top;
      if (position === 'before' || position === 'after') {
        const targetCenterY = targetRect.top + targetRect.height / 2;
        const offsetY = position === 'before' ? -6 : 6;
        nextY = targetCenterY + offsetY - collisionRect.height / 2;
      }

      if (
        (event.code === KeyboardCode.Up || event.code === KeyboardCode.Down) &&
        Math.abs(nextX - collisionRect.left) < 0.5
      ) {
        nextX =
          targetRect.left + (collisionRect.left <= targetRect.left ? 0.5 : -0.5);
      } else if (
        (event.code === KeyboardCode.Left ||
          event.code === KeyboardCode.Right) &&
        Math.abs(nextY - collisionRect.top) < 0.5
      ) {
        nextY = nextY + (collisionRect.top <= nextY ? 0.5 : -0.5);
      }

      return {
        x: nextX,
        y: nextY,
      };
    },
    []
  );

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: workspaceKeyboardCoordinates,
      scrollBehavior: 'auto',
    })
  );

  const resetDragState = useCallback(() => {
    stopTiltAnimation();
    overPositionRef.current = 'after';
    keyboardTargetRef.current = null;
    setActiveLink(null);
    setActiveFolder(null);
    setOverFolderId(null);
    setOverLinkId(null);
    setOverPosition('after');
    setOverNewGroupId(null);
  }, [stopTiltAnimation]);

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      stopTiltAnimation();
      tiltStateRef.current.lastX = 0;
      tiltStateRef.current.lastTime = performance.now();
      overPositionRef.current = 'after';
      keyboardTargetRef.current = null;
      const data = event.active.data.current;
      if (data?.type === 'link' && data.link) {
        setActiveLink(data.link as LinkItem);
        setActiveFolder(null);
      } else if (data?.type === 'sidebar-folder' && data.folder) {
        setActiveFolder(data.folder as Folder);
        setActiveLink(null);
      }
    },
    [stopTiltAnimation]
  );

  const handleDragMove = useCallback(
    (event: DragMoveEvent) => {
      // Keyboard drags move in discrete slot jumps, which would read as velocity spikes.
      const isKeyboardDrag = event.activatorEvent instanceof KeyboardEvent;
      if (!prefersReducedMotionRef.current && !isKeyboardDrag) {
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
        const kbTarget = isKeyboardDrag ? keyboardTargetRef.current : null;
        const nextPos =
          kbTarget &&
          kbTarget.activeId === String(active.id) &&
          (kbTarget.position === 'before' || kbTarget.position === 'after')
            ? kbTarget.position
            : computeOverPosition(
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
      setOverNewGroupId((prev) => (prev === null ? prev : null));
      return;
    }

    const overData = over.data.current;

    if (overData?.type === 'new-group') {
      const nextNewGroupId = String(over.id);
      setOverNewGroupId((prev) =>
        prev === nextNewGroupId ? prev : nextNewGroupId
      );
      setOverFolderId((prev) => (prev === null ? prev : null));
      setOverLinkId((prev) => (prev === null ? prev : null));
      return;
    }

    setOverNewGroupId((prev) => (prev === null ? prev : null));

    if (
      (overData?.type === 'folder' || overData?.type === 'sidebar-folder') &&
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

      const kbTarget =
        event.activatorEvent instanceof KeyboardEvent
          ? keyboardTargetRef.current
          : null;
      const nextPos =
        kbTarget &&
        kbTarget.activeId === String(active.id) &&
        (kbTarget.position === 'before' || kbTarget.position === 'after')
          ? kbTarget.position
          : computeOverPosition(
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
      const isKeyboardDrag = event.activatorEvent instanceof KeyboardEvent;
      const currentOverPosition = overPositionRef.current;
      const pendingKeyboardTarget = isKeyboardDrag
        ? keyboardTargetRef.current
        : null;
      resetDragState();

      if (!over && !pendingKeyboardTarget) {
        return;
      }

      const activeData = active.data.current;
      const overData = over?.data.current;
      const storeState = useLinkStore.getState();

      if (activeData?.type === 'sidebar-folder') {
        const sourceFolderId = String(activeData.folderId || '');
        const targetFolderId = String(
          (pendingKeyboardTarget?.activeId === String(active.id)
            ? pendingKeyboardTarget.folderId
            : '') ||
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

      const restoreKeyboardFocusIfNeeded = () => {
        if (!isKeyboardDrag) return;
        requestAnimationFrame(() => {
          if (
            !document.activeElement ||
            document.activeElement === document.body
          ) {
            const movedHandle = document
              .getElementById(`tab-link-card-${draggedLink.id}`)
              ?.querySelector<HTMLElement>('button[aria-roledescription]');
            movedHandle?.focus({ preventScroll: true });
          }
        });
      };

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
        restoreKeyboardFocusIfNeeded();
      };

      // Authoritative keyboard drop target: guarantees exact slot order and zero cross-surface leaks.
      if (
        pendingKeyboardTarget &&
        pendingKeyboardTarget.activeId === activeLinkId
      ) {
        if (pendingKeyboardTarget.position === 'self') {
          return;
        }
        if (pendingKeyboardTarget.folderId === '__new_group__') {
          const { moveLinkToNewDefaultGroup } = await import(
            '@/lib/tab-group-drop'
          );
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
        const resolvedFolderId =
          pendingKeyboardTarget.folderId === '__ungrouped__'
            ? null
            : pendingKeyboardTarget.folderId;
        if (pendingKeyboardTarget.position === 'folder') {
          await executeIsolatedLinkMove(resolvedFolderId, null, 'after');
          return;
        }
        if (pendingKeyboardTarget.overId === draggedLink.id) {
          return;
        }
        await executeIsolatedLinkMove(
          resolvedFolderId,
          pendingKeyboardTarget.overId,
          pendingKeyboardTarget.position
        );
        return;
      }

      if (!over) return;

      if (overData?.type === 'new-group') {
        const { moveLinkToNewDefaultGroup } = await import(
          '@/lib/tab-group-drop'
        );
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
        (overData?.type === 'folder' || overData?.type === 'sidebar-folder') &&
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

  const describeDndItem = useCallback(
    (item: Active | Over | null): string | null => {
      if (!item) return null;
      const data = item.data.current;
      const idStr = String(item.id);
      const storeState = useLinkStore.getState();

      if (
        data?.type === 'new-group' ||
        idStr === 'new-group-drop-zone' ||
        idStr === 'sidebar-new-group-drop'
      ) {
        return t.dnd.newGroupTarget;
      }

      if (data?.type === 'link') {
        const linkObj =
          (data.link as LinkItem | undefined) ??
          storeState.links.find((l) => l.id === idStr);
        const title = linkObj?.title?.trim();
        return title ? t.dnd.tabItem(title) : t.dnd.fallbackItem;
      }

      if (data?.type === 'folder' || data?.type === 'sidebar-folder') {
        const folderId = String(data.folderId ?? '');
        if (folderId === '__ungrouped__') {
          return t.dnd.groupItem(t.board.ungroupedGroupTitle);
        }
        const folderObj =
          (data.folder as Folder | undefined) ??
          storeState.folders.find((f) => f.id === folderId);
        const name = folderObj?.name?.trim();
        return name ? t.dnd.groupItem(name) : t.dnd.fallbackItem;
      }

      const matchedLink = storeState.links.find((l) => l.id === idStr);
      if (matchedLink?.title?.trim()) {
        return t.dnd.tabItem(matchedLink.title.trim());
      }

      const strippedFolderId = idStr.replace(
        /^(folder-col|sidebar-folder|bottom-folder):/,
        ''
      );
      if (strippedFolderId === '__ungrouped__') {
        return t.dnd.groupItem(t.board.ungroupedGroupTitle);
      }
      const matchedFolder = storeState.folders.find(
        (f) => f.id === strippedFolderId
      );
      if (matchedFolder?.name?.trim()) {
        return t.dnd.groupItem(matchedFolder.name.trim());
      }

      return t.dnd.fallbackItem;
    },
    [t]
  );

  const accessibility = useMemo<{
    announcements: Announcements;
    screenReaderInstructions: ScreenReaderInstructions;
  }>(
    () => ({
      screenReaderInstructions: {
        draggable: t.dnd.screenReaderInstructions,
      },
      announcements: {
        onDragStart({ active }) {
          const itemLabel = describeDndItem(active) ?? t.dnd.fallbackItem;
          return t.dnd.onDragStart(itemLabel);
        },
        onDragOver({ active, over }) {
          const itemLabel = describeDndItem(active) ?? t.dnd.fallbackItem;
          const targetLabel = describeDndItem(over);
          return t.dnd.onDragOver(itemLabel, targetLabel);
        },
        onDragEnd({ active, over }) {
          const itemLabel = describeDndItem(active) ?? t.dnd.fallbackItem;
          const targetLabel = describeDndItem(over);
          return t.dnd.onDragEnd(itemLabel, targetLabel);
        },
        onDragCancel({ active }) {
          const itemLabel = describeDndItem(active) ?? t.dnd.fallbackItem;
          return t.dnd.onDragCancel(itemLabel);
        },
      },
    }),
    [t, describeDndItem]
  );

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    prefersReducedMotionRef.current = mq.matches;
    setPrefersReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => {
      prefersReducedMotionRef.current = event.matches;
      setPrefersReducedMotion(event.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const dropAnimation = useMemo<DropAnimation | null>(() => {
    if (prefersReducedMotion) return null;
    return {
      duration: 180,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    };
  }, [prefersReducedMotion]);

  const resolvedActiveFolderLabel =
    activeLinkFolderName || t.board.ungroupedGroupTitle;

  const hoverSnapshotRef = useRef<WorkspaceDndHoverSnapshot>(
    DEFAULT_HOVER_SNAPSHOT
  );
  const hoverListenersRef = useRef<Set<() => void>>(new Set());
  const [hoverStore] = useState<WorkspaceDndHoverStore>(() => ({
    getSnapshot: () => hoverSnapshotRef.current,
    subscribe: (listener) => {
      hoverListenersRef.current.add(listener);
      return () => {
        hoverListenersRef.current.delete(listener);
      };
    },
  }));

  useEffect(() => {
    const prev = hoverSnapshotRef.current;
    const nextActiveLinkId = activeLink?.id ?? null;
    if (
      prev.activeLinkId === nextActiveLinkId &&
      prev.overFolderId === overFolderId &&
      prev.overLinkId === overLinkId &&
      prev.overPosition === overPosition
    ) {
      return;
    }
    hoverSnapshotRef.current = {
      activeLinkId: nextActiveLinkId,
      overFolderId,
      overLinkId,
      overPosition,
    };
    for (const listener of hoverListenersRef.current) {
      listener();
    }
  }, [activeLink?.id, overFolderId, overLinkId, overPosition]);

  const activeContextValue = useMemo<WorkspaceDndActiveContextValue>(
    () => ({
      activeLink,
      activeFolder,
    }),
    [activeLink, activeFolder]
  );

  const contextValue = useMemo<WorkspaceDndContextValue>(
    () => ({
      activeLink,
      activeFolder,
      overFolderId,
      overNewGroupId,
    }),
    [activeLink, activeFolder, overFolderId, overNewGroupId]
  );

  const linkTargetContextValue = useMemo<WorkspaceDndLinkTargetContextValue>(
    () => ({
      overLinkId,
      overPosition,
    }),
    [overLinkId, overPosition]
  );

  return (
    <WorkspaceDndActiveContext.Provider value={activeContextValue}>
      <WorkspaceDndHoverStoreContext.Provider value={hoverStore}>
        <WorkspaceDndContext.Provider value={contextValue}>
          <WorkspaceDndLinkTargetContext.Provider value={linkTargetContextValue}>
            <DndContext
              sensors={sensors}
              collisionDetection={customCollisionDetection}
              accessibility={accessibility}
              onDragStart={handleDragStart}
              onDragMove={handleDragMove}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onDragCancel={resetDragState}
            >
              {children}

              <DragOverlay dropAnimation={dropAnimation} modifiers={OVERLAY_MODIFIERS}>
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
                        {activeOverlayFaviconUrl ? (
                          <img
                            src={activeOverlayFaviconUrl}
                            alt=""
                            width={16}
                            height={16}
                            loading="eager"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={() => {
                              setOverlayFaviconStage((prev) =>
                                prev < activeLinkFaviconCandidates.length
                                  ? prev + 1
                                  : prev
                              );
                            }}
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
                        <p className="tf-text-sm font-medium text-[var(--tf-text)] truncate">
                          {activeLink.title}
                        </p>
                        <p className="flex items-center gap-1.5 tf-text-sm text-[var(--tf-text-muted)] truncate">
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
                    <FolderIcon
                      className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                      aria-hidden="true"
                    />
                    <span>{activeFolder.name}</span>
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          </WorkspaceDndLinkTargetContext.Provider>
        </WorkspaceDndContext.Provider>
      </WorkspaceDndHoverStoreContext.Provider>
    </WorkspaceDndActiveContext.Provider>
  );
}
