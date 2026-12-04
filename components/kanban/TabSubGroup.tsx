'use client';

import React, { useEffect, useState } from 'react';
import { Globe, Play } from 'lucide-react';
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
  // 0 = site favicon, 1 = google.com/s2/favicons fallback, 2 = Globe icon
  const [iconStage, setIconStage] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setIconStage(0);
  }, [subGroup.favicon, subGroup.domain]);

  const primaryIconUrl = subGroup.favicon
    ? formatFaviconUrl(subGroup.favicon, subGroup.domain)
    : '';
  const googleFallbackUrl = subGroup.domain
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
        subGroup.domain
      )}&sz=64`
    : '';
  const isPrimaryAlreadyGoogle = primaryIconUrl.includes(
    'google.com/s2/favicons'
  );
  const activeIconUrl =
    iconStage === 0
      ? primaryIconUrl || googleFallbackUrl
      : iconStage === 1 && !isPrimaryAlreadyGoogle
      ? googleFallbackUrl
      : '';

  return (
    <div
      data-testid={`tab-subgroup-${subGroup.key}`}
      data-dnd-group-container="true"
      className="rounded-[var(--tf-radius-md)] border border-[var(--tf-lane-subgroup-border,var(--tf-border))] bg-[var(--tf-canvas)]/60 p-1.5 transition-colors duration-150 ease-out"
    >
      <div className="px-1.5 pb-1.5 mb-1.5 border-b border-[var(--tf-lane-subgroup-border,var(--tf-border))] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {subGroup.kind === 'youtube-channel' ? (
            <Play
              aria-hidden="true"
              className="w-3.5 h-3.5 fill-current text-[var(--tf-danger)] shrink-0"
            />
          ) : activeIconUrl ? (
            <img
              src={activeIconUrl}
              alt=""
              width={14}
              height={14}
              loading="lazy"
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              onError={() => {
                setIconStage((prev) => {
                  if (
                    prev === 0 &&
                    primaryIconUrl &&
                    !isPrimaryAlreadyGoogle &&
                    googleFallbackUrl &&
                    googleFallbackUrl !== primaryIconUrl
                  ) {
                    return 1;
                  }
                  return 2;
                });
              }}
              className="w-3.5 h-3.5 rounded-[2px] object-contain shrink-0"
            />
          ) : (
            <Globe
              aria-hidden="true"
              className="w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0"
            />
          )}
          <span
            title={subGroup.label}
            className="tf-text-sm font-semibold text-[var(--tf-text-secondary)] truncate"
          >
            {subGroup.label}
          </span>
        </div>
        <span className="tf-text-sm tf-tabular text-[var(--tf-text-muted)] shrink-0">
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
