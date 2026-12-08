'use client';

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { CheckSquare, ExternalLink, MoreVertical, Plus } from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { useLanguageStore } from '@/store/useLanguageStore';
import {
  MAX_FOLDER_NAME_BYTES,
  clusterGroupLinksBySource,
  sanitizeFolderNameInput,
  truncateUtf8,
} from '@/lib/kanban-rules';
import {
  Folder,
  LinkItem,
  LinkStatus,
  TabGroupColor,
} from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import { ColorSwatchPicker } from '@/components/ColorSwatchPicker';
import { EmptyLaneState } from '@/components/EmptyLaneState';
import {
  getTabGroupCssVars,
  TabGroupStyleEntry,
} from '@/components/kanban/tab-group-styles';
import { TabCard, TabCardMetaPatch } from '@/components/kanban/TabCard';
import { TabSubGroup } from '@/components/kanban/TabSubGroup';

const NOOP_SORTING_STRATEGY = () => null;

interface PopoverPosition {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placeAbove: boolean;
}

function computePopoverPosition(
  triggerEl: HTMLElement,
  estimatedWidth: number,
  estimatedHeight: number
): PopoverPosition {
  const margin = 8;
  const gap = 6;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const rect = triggerEl.getBoundingClientRect();

  const effectiveWidth = Math.min(estimatedWidth, viewportW - margin * 2);
  const left = Math.min(
    Math.max(margin, rect.right - effectiveWidth),
    Math.max(margin, viewportW - effectiveWidth - margin)
  );

  const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
  const spaceAbove = Math.max(0, rect.top - gap - margin);
  const placeAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

  if (placeAbove) {
    const bottom = Math.min(
      Math.max(margin, viewportH - rect.top + gap),
      Math.max(margin, viewportH - margin - 100)
    );
    return {
      left,
      bottom,
      maxHeight: Math.max(100, Math.floor(viewportH - bottom - margin)),
      placeAbove: true,
    };
  }

  const top = Math.min(
    Math.max(margin, rect.bottom + gap),
    Math.max(margin, viewportH - margin - 100)
  );
  return {
    left,
    top,
    maxHeight: Math.max(100, Math.floor(viewportH - top - margin)),
    placeAbove: false,
  };
}

export interface LaneClusterEntry {
  groupLinks: LinkItem[];
  itemIds: string[];
  itemIdSet: Set<string>;
  items: ReturnType<typeof clusterGroupLinksBySource>['items'];
}

export interface LaneColumnProps {
  group: Folder;
  parentPath?: string | null;
  style: TabGroupStyleEntry;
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
  laneHighlightedLinkId: string | null;
  selectedLinkIds: ReadonlySet<string>;
  isSelectionMode: boolean;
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
  onOpenAllInGroup: (groupLinks: LinkItem[], groupName: string) => void;
  onQuickSaveUrl: (url: string, folderId: string) => Promise<boolean>;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDeleteLink: (linkId: string) => void;
  onToggleSelectLink: (
    linkId: string,
    opts: { shiftKey: boolean; groupId: string }
  ) => void;
  onToggleSelectGroup: (groupId: string, groupLinks: LinkItem[]) => void;
  onEditLink?: (link: LinkItem) => void;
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
  parentPath,
  style,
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
  laneHighlightedLinkId,
  selectedLinkIds,
  isSelectionMode,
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
  onToggleSelectLink,
  onToggleSelectGroup,
  onEditLink,
  onDragOverLink,
  onDropOnLink,
}: LaneColumnProps) {
  const t = useLanguageStore((s) => s.t);
  const { setNodeRef } = useDroppable({
    id: `folder-col:${group.id}`,
    data: { type: 'folder', folderId: group.id, folder: group },
  });

  const isVirtualUngrouped = group.id === '__ungrouped__';
  const showColorPicker = isColorPickerOpen && !isVirtualUngrouped;
  const colorPopoverPresence = useAnimatedPresence(showColorPicker, 140);
  const actionsPopoverPresence = useAnimatedPresence(isActionsMenuOpen, 140);

  // Local rename draft keeps typing strictly inside this lane (zero board/sibling re-renders).
  const [draftName, setDraftName] = useState(group.name);
  const cancelledEditRef = useRef(false);
  const wasEditingRef = useRef(false);

  const colorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const colorPopoverRef = useRef<HTMLDivElement | null>(null);
  const actionsPopoverRef = useRef<HTMLDivElement | null>(null);
  const [colorPopoverPos, setColorPopoverPos] = useState<PopoverPosition | null>(
    null
  );
  const [actionsPopoverPos, setActionsPopoverPos] =
    useState<PopoverPosition | null>(null);

  useEffect(() => {
    if (isEditingName && !wasEditingRef.current) {
      setDraftName(group.name);
      cancelledEditRef.current = false;
    }
    wasEditingRef.current = isEditingName;
  }, [isEditingName, group.name]);

  // Measure and clamp portaled ColorPicker position against viewport edges.
  useLayoutEffect(() => {
    if (!showColorPicker || !colorTriggerRef.current) {
      return;
    }
    const isDesktop = window.innerWidth >= 768;
    const initial = computePopoverPosition(
      colorTriggerRef.current,
      isDesktop ? 196 : 282,
      isDesktop ? 132 : 190
    );
    setColorPopoverPos(initial);

    const frame = requestAnimationFrame(() => {
      if (colorTriggerRef.current && colorPopoverRef.current) {
        const popRect = colorPopoverRef.current.getBoundingClientRect();
        if (popRect.width > 0 && popRect.height > 0) {
          setColorPopoverPos(
            computePopoverPosition(
              colorTriggerRef.current,
              popRect.width,
              popRect.height
            )
          );
        }
      }
      const activeSwatch =
        colorPopoverRef.current?.querySelector<HTMLButtonElement>(
          'button[aria-pressed="true"]'
        ) ??
        colorPopoverRef.current?.querySelector<HTMLButtonElement>('button');
      activeSwatch?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [showColorPicker]);

  // Measure and clamp portaled ActionsMenu position against viewport edges.
  useLayoutEffect(() => {
    if (!isActionsMenuOpen || !actionsTriggerRef.current) {
      return;
    }
    const initial = computePopoverPosition(actionsTriggerRef.current, 196, 108);
    setActionsPopoverPos(initial);

    const frame = requestAnimationFrame(() => {
      if (actionsTriggerRef.current && actionsPopoverRef.current) {
        const popRect = actionsPopoverRef.current.getBoundingClientRect();
        if (popRect.width > 0 && popRect.height > 0) {
          setActionsPopoverPos(
            computePopoverPosition(
              actionsTriggerRef.current,
              popRect.width,
              popRect.height
            )
          );
        }
      }
      const firstItem =
        actionsPopoverRef.current?.querySelector<HTMLButtonElement>(
          '[role="menuitem"]:not([disabled])'
        );
      firstItem?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isActionsMenuOpen]);

  // Close open lane popover on outside click, Escape (when no modal dialog is open), Ctrl+K, scroll, resize, or modal open.
  useEffect(() => {
    if (!showColorPicker && !isActionsMenuOpen) return;

    const activeTrigger = showColorPicker
      ? colorTriggerRef.current
      : actionsTriggerRef.current;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        colorPopoverRef.current?.contains(target) ||
        actionsPopoverRef.current?.contains(target) ||
        colorTriggerRef.current?.contains(target) ||
        actionsTriggerRef.current?.contains(target)
      ) {
        return;
      }
      onClosePopovers();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        onClosePopovers();
        return;
      }
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        e.stopPropagation();
        onClosePopovers();
        requestAnimationFrame(() => {
          if (activeTrigger?.isConnected) {
            activeTrigger.focus();
          }
        });
      }
    };

    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (
        target &&
        (colorPopoverRef.current?.contains(target) ||
          actionsPopoverRef.current?.contains(target))
      ) {
        return;
      }
      onClosePopovers();
    };

    const handleResize = () => {
      onClosePopovers();
    };

    const handleExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        onClosePopovers();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
    };
  }, [showColorPicker, isActionsMenuOpen, onClosePopovers]);

  const handleActionsMenuKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (
        e.key !== 'ArrowDown' &&
        e.key !== 'ArrowUp' &&
        e.key !== 'Home' &&
        e.key !== 'End'
      ) {
        return;
      }
      const items = Array.from(
        e.currentTarget.querySelectorAll<HTMLButtonElement>(
          '[role="menuitem"]:not([disabled])'
        )
      );
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Home') {
        items[0].focus();
      } else if (e.key === 'End') {
        items[items.length - 1].focus();
      } else if (e.key === 'ArrowDown') {
        items[(idx + 1) % items.length].focus();
      } else if (e.key === 'ArrowUp') {
        items[(idx - 1 + items.length) % items.length].focus();
      }
    },
    []
  );

  const handleAddViaModal = useCallback(
    (folderId: string) => {
      onOpenAddModal(
        LinkStatus.UNREAD,
        folderId === '__ungrouped__' ? undefined : folderId
      );
    },
    [onOpenAddModal]
  );

  const colorKey: TabGroupColor = group.color ?? 'blue';
  const isGroupReorderTarget = reorderPosition !== null;
  const laneAriaName = parentPath ? `${parentPath} / ${group.name}` : group.name;
  const colorPopoverId = `lane-color-picker-${group.id}`;

  return (
    <section
      ref={setNodeRef}
      id={`tab-group-col-${group.id}`}
      tabIndex={-1}
      style={getTabGroupCssVars(style)}
      data-focused={
        isFocused &&
        !isDraggingThisGroup &&
        !isGroupReorderTarget &&
        !isDropTarget
          ? 'true'
          : undefined
      }
      aria-label={t.board.tabGroupAria(laneAriaName)}
      onClick={() => onFocusGroup(group.id)}
      onDragOver={(e) => onDragOverLane(e, group.id)}
      onDragLeave={(e) => onDragLeaveLane(e, group.id)}
      onDrop={(e) => onDropOnLane(e, group.id)}
      className={`tf-lane relative overflow-hidden w-[min(calc(100vw-3.5rem),304px)] sm:w-[276px] md:w-[288px] lg:w-[300px] shrink-0 flex flex-col max-h-full rounded-[var(--tf-radius-lg)] border transition-[opacity,scale,background-color,border-color] duration-[180ms] ease-out focus-visible:outline-2 focus-visible:outline-[var(--tf-accent)] focus-visible:outline-offset-2 ${
        isDraggingThisGroup
          ? 'opacity-50 scale-[0.98] border-dashed border-[var(--tf-accent)]'
          : isGroupReorderTarget
          ? 'border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]'
          : isDropTarget
          ? 'border-dashed border-[var(--tf-accent)] ring-2 ring-[var(--tf-accent)]/40'
          : ''
      }`}
    >
      {reorderPosition === 'before' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-1.5 rounded-l-[var(--tf-radius-lg)] bg-[var(--tf-accent)] z-30"
        />
      )}
      {reorderPosition === 'after' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-1.5 rounded-r-[var(--tf-radius-lg)] bg-[var(--tf-accent)] z-30"
        />
      )}

      <div className="shrink-0 rounded-t-[calc(var(--tf-radius-lg)-1px)] overflow-hidden">
        <div
          aria-hidden="true"
          className={`h-1 w-full shrink-0 ${style.topBar}`}
        />

        <header
          draggable={!isEditingName && !isVirtualUngrouped}
          onDragStart={(e) => onHeaderDragStart(e, group)}
          onDragEnd={onHeaderDragEnd}
          title={
            !isEditingName && !isVirtualUngrouped
              ? t.board.dragGroupTitle
              : undefined
          }
          className={`tf-lane-header px-2.5 sm:px-3 py-2 border-b flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 select-none transition-colors duration-150 ease-out ${
            !isEditingName && !isVirtualUngrouped
              ? 'cursor-grab active:cursor-grabbing'
              : ''
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {isVirtualUngrouped ? (
              <h2 className="tf-lane-title tf-text-body font-semibold truncate min-w-0 flex-1 px-0.5 py-0.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] flex items-center">
                {group.name}
              </h2>
            ) : (
              <>
                <h2 className="sr-only">{laneAriaName}</h2>
                <div className="inline-flex items-center gap-1 min-w-0 flex-1">
                  {parentPath && !isEditingName && (
                    <span
                      data-testid={`lane-parent-breadcrumb-${group.id}`}
                      title={`${parentPath} / ${group.name}`}
                      className="tf-lane-breadcrumb tf-text-sm font-medium leading-none truncate max-w-[38%] shrink"
                    >
                      {parentPath} /
                    </span>
                  )}
                  <input
                    id={`tab-group-title-input-${group.id}`}
                    type="text"
                    maxLength={MAX_FOLDER_NAME_BYTES}
                    value={isEditingName ? draftName : group.name}
                    onFocus={() => {
                      if (!isEditingName) {
                        setDraftName(group.name);
                        cancelledEditRef.current = false;
                        onStartEditingGroup(group.id);
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if ((e.nativeEvent as InputEvent).isComposing) {
                        setDraftName(raw);
                      } else {
                        setDraftName(truncateUtf8(raw, MAX_FOLDER_NAME_BYTES));
                      }
                    }}
                    onCompositionEnd={(e) => {
                      setDraftName(
                        truncateUtf8(e.currentTarget.value, MAX_FOLDER_NAME_BYTES)
                      );
                    }}
                    onBlur={() => {
                      if (cancelledEditRef.current) {
                        cancelledEditRef.current = false;
                        return;
                      }
                      const sanitized = sanitizeFolderNameInput(
                        draftName,
                        MAX_FOLDER_NAME_BYTES
                      );
                      onCommitGroupName(group.id, sanitized);
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) {
                        return;
                      }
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
                    className={`tf-lane-title w-full min-w-0 flex-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] bg-transparent tf-text-body font-semibold truncate rounded-[var(--tf-radius-sm)] px-1.5 py-0.5 ${
                      parentPath && !isEditingName ? '-mr-1' : '-mx-1'
                    } border border-transparent focus:border-[var(--tf-border-control)] focus:bg-[var(--tf-card)] focus:text-[var(--tf-text)] transition-colors duration-150 ease-out cursor-text`}
                  />
                </div>
              </>
            )}

            <span className="tf-lane-count tf-text-sm tf-tabular font-semibold leading-none px-1 py-0.5 shrink-0">
              {groupLinks.length}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0 relative">
            {!isVirtualUngrouped && (
              <button
                ref={colorTriggerRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleColorPicker(group.id);
                }}
                aria-expanded={showColorPicker}
                aria-controls={showColorPicker ? colorPopoverId : undefined}
                aria-label={t.board.changeColorAria(group.name)}
                title={t.board.changeColorTitle}
                className="tf-lane-action min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] inline-flex items-center justify-center transition-colors duration-150 ease-out tf-press"
              >
                <span
                  aria-hidden="true"
                  className="tf-lane-swatch w-3.5 h-3.5 rounded-full"
                />
              </button>
            )}

            {colorPopoverPresence.shouldRender &&
              colorPopoverPos &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={colorPopoverRef}
                  id={colorPopoverId}
                  data-state={colorPopoverPresence.dataState}
                  onAnimationEnd={colorPopoverPresence.handleAnimationEnd}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: 'fixed',
                    left: `${colorPopoverPos.left}px`,
                    ...(colorPopoverPos.placeAbove
                      ? { bottom: `${colorPopoverPos.bottom}px` }
                      : { top: `${colorPopoverPos.top}px` }),
                    maxHeight: `${colorPopoverPos.maxHeight}px`,
                  }}
                  className={`z-40 overflow-y-auto p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop w-max max-w-[calc(100vw-1rem)] ${
                    colorPopoverPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
                  } ${
                    colorPopoverPos.placeAbove
                      ? 'origin-bottom-right'
                      : 'origin-top-right'
                  }`}
                >
                  <ColorSwatchPicker
                    selectedColor={colorKey}
                    onSelect={(cKey) => {
                      onSelectColor(group.id, cKey);
                      requestAnimationFrame(() => {
                        if (colorTriggerRef.current?.isConnected) {
                          colorTriggerRef.current.focus();
                        }
                      });
                    }}
                    getColorLabel={(cKey) => t.board.colors[cKey]}
                    groupAriaLabel={t.chromeImport.colorLabel}
                    ringOffsetClass="ring-offset-[var(--tf-elevated)]"
                  />
                </div>,
                document.body
              )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClosePopovers();
                onOpenAddModal(
                  LinkStatus.UNREAD,
                  isVirtualUngrouped ? undefined : group.id
                );
              }}
              title={t.board.addLinkToGroupTitle(group.name)}
              aria-label={t.board.addLinkToGroupAria(group.name)}
              className="tf-lane-action hidden md:inline-flex min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 items-center justify-center rounded-[var(--tf-radius-sm)] transition-colors duration-150 ease-out tf-press"
            >
              <Plus
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4"
                aria-hidden="true"
              />
            </button>

            <button
              ref={actionsTriggerRef}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleActionsMenu(group.id);
              }}
              aria-expanded={isActionsMenuOpen}
              aria-haspopup="menu"
              aria-label={t.board.groupActionsAria(group.name)}
              className="tf-lane-action min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] transition-colors duration-150 ease-out tf-press"
            >
              <MoreVertical
                className="w-4 h-4 md:w-3.5 md:h-3.5 touch:w-4 touch:h-4"
                aria-hidden="true"
              />
            </button>

            {actionsPopoverPresence.shouldRender &&
              actionsPopoverPos &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={actionsPopoverRef}
                  role="menu"
                  aria-label={t.board.groupActionsAria(group.name)}
                  data-state={actionsPopoverPresence.dataState}
                  onAnimationEnd={actionsPopoverPresence.handleAnimationEnd}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={handleActionsMenuKeyDown}
                  style={{
                    position: 'fixed',
                    left: `${actionsPopoverPos.left}px`,
                    ...(actionsPopoverPos.placeAbove
                      ? { bottom: `${actionsPopoverPos.bottom}px` }
                      : { top: `${actionsPopoverPos.top}px` }),
                    maxHeight: `${actionsPopoverPos.maxHeight}px`,
                  }}
                  className={`z-40 overflow-y-auto min-w-[176px] max-w-[calc(100vw-1rem)] p-1 rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop flex flex-col gap-0.5 ${
                    actionsPopoverPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
                  } ${
                    actionsPopoverPos.placeAbove
                      ? 'origin-bottom-right'
                      : 'origin-top-right'
                  }`}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClosePopovers();
                      onOpenAddModal(
                        LinkStatus.UNREAD,
                        isVirtualUngrouped ? undefined : group.id
                      );
                    }}
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.emptyLane.addLink}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={groupLinks.length === 0}
                    onClick={() => {
                      // Restore focus to trigger before closing so any confirmation dialog captures it.
                      actionsTriggerRef.current?.focus();
                      onClosePopovers();
                      onOpenAllInGroup(groupLinks, group.name);
                    }}
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] disabled:opacity-50 rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="tf-tabular">
                      {t.board.openAllCount(groupLinks.length)}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`lane-select-tabs-btn-${group.id}`}
                    disabled={groupLinks.length === 0}
                    onClick={() => {
                      onClosePopovers();
                      onToggleSelectGroup(group.id, groupLinks);
                    }}
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center gap-2 px-2.5 py-1.5 text-left tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] disabled:opacity-50 rounded-[var(--tf-radius-md)] transition-colors duration-150 ease-out tf-press whitespace-nowrap"
                  >
                    <CheckSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {isSelectionMode
                        ? t.bulk.selectAllInGroup
                        : t.bulk.selectTabsMenu}
                    </span>
                  </button>
                </div>,
                document.body
              )}
          </div>
        </header>
      </div>

      <div
        data-tab-list-scroll="true"
        onDragOver={(e) => onDragOverTabList(e, group.id)}
        onDrop={(e) => onDropOnLane(e, group.id)}
        className={`tf-lane-body p-2 rounded-b-[calc(var(--tf-radius-lg)-1px)] ${
          cardDensity === 'compact' ? 'space-y-1' : 'space-y-1.5'
        } flex-1 min-h-0 overflow-y-auto overscroll-contain transition-colors duration-150 ease-out ${
          isDropTarget ? 'bg-[var(--tf-accent-soft)]' : ''
        }`}
      >
        {isLoading ? (
          <div
            role="status"
            aria-live="polite"
            className={
              cardDensity === 'compact'
                ? 'space-y-1 py-0.5'
                : 'space-y-1.5 py-0.5'
            }
          >
            <p className="px-1 tf-text-sm text-[var(--tf-text-muted)]">
              {t.auth.loading}
            </p>
            <div
              aria-hidden="true"
              className={`${
                cardDensity === 'compact' ? 'h-10' : 'h-14'
              } rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] animate-pulse`}
            />
            <div
              aria-hidden="true"
              className={`${
                cardDensity === 'compact' ? 'h-10' : 'h-14'
              } rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] animate-pulse`}
            />
          </div>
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
                    highlightedLinkId={subHighlightedLinkId}
                    selectedLinkIds={selectedLinkIds}
                    isSelectionMode={isSelectionMode}
                    activeDropLinkId={subHasDrop ? activeGroupDropLinkId : null}
                    activeDropPosition={subHasDrop ? activeGroupDropPosition : null}
                    onUpdateLinkMeta={onUpdateLinkMeta}
                    onDelete={onDeleteLink}
                    onToggleSelectLink={onToggleSelectLink}
                    onEditLink={onEditLink}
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
                  isHighlighted={laneHighlightedLinkId === entry.link.id}
                  isSelected={selectedLinkIds.has(entry.link.id)}
                  isSelectionMode={isSelectionMode}
                  dropPosition={
                    activeGroupDropLinkId === entry.link.id
                      ? activeGroupDropPosition
                      : null
                  }
                  onUpdateLinkMeta={onUpdateLinkMeta}
                  onDelete={onDeleteLink}
                  onToggleSelect={onToggleSelectLink}
                  onEditLink={onEditLink}
                  onDragOverLink={onDragOverLink}
                  onDropOnLink={onDropOnLink}
                />
              );
            })}

            {isDropTarget && !activeGroupDropLinkId && (
              <div className="rounded-[var(--tf-radius-md)] border border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] px-3 py-2.5 text-center tf-text-sm font-medium text-[var(--tf-accent-text)]">
                {t.board.dropToAdd(group.name)}
              </div>
            )}
          </SortableContext>
        )}
      </div>
    </section>
  );
});
