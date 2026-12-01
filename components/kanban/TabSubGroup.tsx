'use client';

import React, { useState } from 'react';
import { Globe, Play } from 'lucide-react';
import { useThemeStore } from '@/store/useThemeStore';
import type { TabSubGroup as TabSubGroupModel } from '@/lib/kanban-rules';
import { LinkItem } from '@/lib/types';
import { formatFaviconUrl } from '@/lib/tab-group-drop';
import { TabCard, TabCardMetaPatch } from '@/components/kanban/TabCard';

export interface TabSubGroupProps {
  subGroup: TabSubGroupModel;
  groupId: string;
  density: 'rich' | 'compact';
  draggedLinkId: string | null;
  highlightedLinkId?: string | null;
  activeDropLinkId: string | null;
  activeDropPosition: 'before' | 'after' | null;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDelete: (linkId: string) => void;
  onDragEnd: () => void;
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

export const TabSubGroup = React.memo(function TabSubGroup({
  subGroup,
  groupId,
  density,
  draggedLinkId,
  highlightedLinkId,
  activeDropLinkId,
  activeDropPosition,
  onUpdateLinkMeta,
  onDelete,
  onDragEnd,
  onDragOverLink,
  onDropOnLink,
}: TabSubGroupProps) {
  const [iconFailed, setIconFailed] = useState(false);
  const { mode } = useThemeStore();

  return (
    <div
      data-testid={`tab-subgroup-${subGroup.key}`}
      data-dnd-group-container="true"
      className={`rounded-md border p-1.5 ${
        density === 'compact' ? 'space-y-1' : 'space-y-1.5'
      } transition-colors ${
        mode === 'light'
          ? 'bg-[#DFEAF7] border-[#B6CBE6]'
          : 'bg-[#1C2230] border-[#323A4E]'
      }`}
    >
      <div className="px-1 py-0.5 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {subGroup.kind === 'youtube-channel' ? (
            <span className="w-3.5 h-3.5 rounded bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0 text-red-500">
              <Play className="w-2 h-2 fill-current" />
            </span>
          ) : (
            <span className="w-3.5 h-3.5 rounded bg-[var(--tf-surface)] border border-[var(--tf-border)] flex items-center justify-center shrink-0 overflow-hidden">
              {!iconFailed && subGroup.favicon ? (
                <img
                  src={formatFaviconUrl(subGroup.favicon)}
                  alt=""
                  width={10}
                  height={10}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => setIconFailed(true)}
                  className="w-2.5 h-2.5 object-contain"
                />
              ) : (
                <Globe className="w-2.5 h-2.5 text-[var(--tf-text-muted)]" />
              )}
            </span>
          )}
          <span
            title={subGroup.label}
            className="text-xs font-semibold text-[var(--tf-text-secondary)] truncate"
          >
            {subGroup.label}
          </span>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-[var(--tf-text-muted)] shrink-0">
          {subGroup.links.length}
        </span>
      </div>

      <div className={density === 'compact' ? 'space-y-1' : 'space-y-1.5'}>
        {subGroup.links.map((link) => (
          <TabCard
            key={link.id}
            link={link}
            groupId={groupId}
            density={density}
            isDragging={draggedLinkId === link.id}
            isHighlighted={highlightedLinkId === link.id}
            dropPosition={
              activeDropLinkId === link.id && draggedLinkId !== link.id
                ? activeDropPosition
                : null
            }
            onUpdateLinkMeta={onUpdateLinkMeta}
            onDelete={onDelete}
            onDragEnd={onDragEnd}
            onDragOverLink={onDragOverLink}
            onDropOnLink={onDropOnLink}
          />
        ))}
      </div>
    </div>
  );
});
