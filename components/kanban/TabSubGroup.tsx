'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Globe, Play } from 'lucide-react';
import type { TabSubGroup as TabSubGroupModel } from '@/lib/kanban-rules';
import { LinkItem } from '@/lib/types';
import { getFaviconCandidates } from '@/lib/tab-ui-helpers';
import { TabCard, TabCardMetaPatch } from '@/components/kanban/TabCard';

export interface TabSubGroupProps {
  subGroup: TabSubGroupModel;
  groupId: string;
  density: 'rich' | 'compact';
  highlightedLinkId?: string | null;
  selectedLinkIds?: ReadonlySet<string>;
  isSelectionMode?: boolean;
  activeTagFilter?: string | null;
  activeDropLinkId: string | null;
  activeDropPosition: 'before' | 'after' | null;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDelete: (linkId: string) => void;
  onToggleSelectLink?: (
    linkId: string,
    opts: { shiftKey: boolean; groupId: string }
  ) => void;
  onFilterByTag?: (tag: string) => void;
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

export const TabSubGroup = React.memo(function TabSubGroup({
  subGroup,
  groupId,
  density,
  highlightedLinkId,
  selectedLinkIds,
  isSelectionMode = false,
  activeTagFilter = null,
  activeDropLinkId,
  activeDropPosition,
  onUpdateLinkMeta,
  onDelete,
  onToggleSelectLink,
  onFilterByTag,
  onEditLink,
  onDragOverLink,
  onDropOnLink,
}: TabSubGroupProps) {
  const [iconStage, setIconStage] = useState(0);

  useEffect(() => {
    setIconStage(0);
  }, [subGroup.favicon, subGroup.domain]);

  const firstLinkUrl = subGroup.links[0]?.url;
  const iconCandidates = useMemo(
    () => getFaviconCandidates(subGroup.favicon, subGroup.domain, firstLinkUrl),
    [subGroup.favicon, subGroup.domain, firstLinkUrl]
  );
  const activeIconUrl = iconCandidates[iconStage] ?? '';

  return (
    <div
      data-testid={`tab-subgroup-${subGroup.key}`}
      data-dnd-group-container="true"
      className="tf-lane-subgroup rounded-[var(--tf-radius-sm)] p-1 transition-colors duration-150 ease-out"
    >
      <div className="px-1 pb-1 mb-1 border-b border-[var(--tf-lane-subgroup-border,var(--tf-border))] flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {subGroup.kind === 'youtube-channel' ? (
            <Play
              aria-hidden="true"
              className="w-3 h-3 text-[var(--tf-text-muted)] shrink-0"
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
                setIconStage((prev) =>
                  prev < iconCandidates.length ? prev + 1 : prev
                );
              }}
              className="w-3.5 h-3.5 rounded-[var(--tf-radius-xs)] object-contain shrink-0"
            />
          ) : (
            <Globe
              aria-hidden="true"
              className="w-3 h-3 text-[var(--tf-text-muted)] shrink-0"
            />
          )}
          <span
            title={subGroup.label}
            className="tf-card-title font-semibold text-[var(--tf-text-secondary)] truncate"
          >
            {subGroup.label}
          </span>
        </div>
        <span className="tf-card-meta tf-tabular text-[var(--tf-text-muted)] shrink-0">
          {subGroup.links.length}
        </span>
      </div>

      <div
        className={
          density === 'compact'
            ? 'space-y-1 md:space-y-0.5 touch:space-y-1'
            : 'space-y-1'
        }
      >
        {subGroup.links.map((link) => (
          <TabCard
            key={link.id}
            link={link}
            groupId={groupId}
            density={density}
            isHighlighted={highlightedLinkId === link.id}
            isSelected={Boolean(selectedLinkIds?.has(link.id))}
            isSelectionMode={isSelectionMode}
            activeTagFilter={activeTagFilter}
            dropPosition={
              activeDropLinkId === link.id ? activeDropPosition : null
            }
            onUpdateLinkMeta={onUpdateLinkMeta}
            onDelete={onDelete}
            onToggleSelect={onToggleSelectLink}
            onFilterByTag={onFilterByTag}
            onEditLink={onEditLink}
            onDragOverLink={onDragOverLink}
            onDropOnLink={onDropOnLink}
          />
        ))}
      </div>
    </div>
  );
});
