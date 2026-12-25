'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Globe,
  Play,
} from 'lucide-react';
import type { DuplicateLinkInfo } from '@/lib/duplicate-highlight';
import type { TabSubGroup as TabSubGroupModel } from '@/lib/kanban-rules';
import { LinkItem } from '@/lib/types';
import { getFaviconCandidates } from '@/lib/tab-ui-helpers';
import { useLanguageStore } from '@/store/useLanguageStore';
import { TabCard, TabCardMetaPatch } from '@/components/kanban/TabCard';

export interface TabSubGroupProps {
  subGroup: TabSubGroupModel;
  groupId: string;
  density: 'rich' | 'compact';
  highlightedLinkId?: string | null;
  selectedLinkIds?: ReadonlySet<string>;
  isSelectionMode?: boolean;
  activeTagFilter?: string | null;
  duplicateMap?: ReadonlyMap<string, DuplicateLinkInfo>;
  activeDropLinkId: string | null;
  activeDropPosition: 'before' | 'after' | null;
  onUpdateLinkMeta: (linkId: string, patch: TabCardMetaPatch) => void;
  onDelete: (linkId: string) => void;
  onToggleSelectLink?: (
    linkId: string,
    opts: { shiftKey: boolean; groupId: string }
  ) => void;
  onToggleSelectSubGroup?: (groupId: string, links: LinkItem[]) => void;
  onOpenAllSubGroup?: (links: LinkItem[], label: string) => void;
  onFilterByTag?: (tag: string) => void;
  onEditLink?: (link: LinkItem) => void;
  onJumpToDuplicate?: (peerLinkId: string, peerFolderId: string | null) => void;
  onCopyUrl?: (url: string) => void;
  onOpenAndArchive?: (link: LinkItem) => void;
  onOpenMobileSheet?: (link: LinkItem) => void;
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
  duplicateMap,
  activeDropLinkId,
  activeDropPosition,
  onUpdateLinkMeta,
  onDelete,
  onToggleSelectLink,
  onToggleSelectSubGroup,
  onOpenAllSubGroup,
  onFilterByTag,
  onEditLink,
  onJumpToDuplicate,
  onCopyUrl,
  onOpenAndArchive,
  onOpenMobileSheet,
  onDragOverLink,
  onDropOnLink,
}: TabSubGroupProps) {
  const t = useLanguageStore((s) => s.t);
  const [iconStage, setIconStage] = useState(0);
  const [isCollapsed, setIsCollapsed] = useState(false);

  useEffect(() => {
    setIconStage(0);
  }, [subGroup.favicon, subGroup.domain]);

  // Auto-expand if a link inside this subgroup is highlighted or targeted by drop.
  useEffect(() => {
    if (!isCollapsed) return;
    const hasHighlighted =
      highlightedLinkId &&
      subGroup.links.some((item) => item.id === highlightedLinkId);
    const hasDrop =
      activeDropLinkId &&
      subGroup.links.some((item) => item.id === activeDropLinkId);
    if (hasHighlighted || hasDrop) {
      setIsCollapsed(false);
    }
  }, [isCollapsed, highlightedLinkId, activeDropLinkId, subGroup.links]);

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
      <div
        className={`group/sub px-1 ${
          isCollapsed ? 'pb-0.5' : 'pb-1 mb-1 border-b border-[var(--tf-lane-subgroup-border,var(--tf-border))]'
        } flex items-center justify-between gap-1`}
      >
        <button
          type="button"
          data-testid={`tab-subgroup-toggle-${subGroup.key}`}
          aria-expanded={!isCollapsed}
          aria-label={t.lane.toggleSubgroupAria(subGroup.label)}
          onClick={() => setIsCollapsed((prev) => !prev)}
          className="flex items-center gap-1.5 min-w-0 flex-1 min-h-[32px] md:min-h-0 touch:min-h-[44px] text-left rounded-[var(--tf-radius-xs)] hover:text-[var(--tf-text)] transition-colors"
        >
          {isCollapsed ? (
            <ChevronRight
              aria-hidden="true"
              className="w-3 h-3 text-[var(--tf-text-muted)] shrink-0"
            />
          ) : (
            <ChevronDown
              aria-hidden="true"
              className="w-3 h-3 text-[var(--tf-text-muted)] shrink-0"
            />
          )}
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
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          {onOpenAllSubGroup && (
            <button
              type="button"
              data-testid={`tab-subgroup-open-all-${subGroup.key}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenAllSubGroup(subGroup.links, subGroup.label);
              }}
              aria-label={t.lane.openAllInSubgroup}
              title={t.lane.openAllInSubgroup}
              className="min-w-[36px] min-h-[36px] md:min-w-0 md:min-h-0 md:w-6 md:h-6 touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-xs)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] md:opacity-0 md:group-hover/sub:opacity-100 md:focus-visible:opacity-100 transition-opacity"
            >
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          {onToggleSelectSubGroup && (
            <button
              type="button"
              data-testid={`tab-subgroup-select-all-${subGroup.key}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelectSubGroup(groupId, subGroup.links);
              }}
              aria-label={t.lane.selectAllInSubgroup}
              title={t.lane.selectAllInSubgroup}
              className="min-w-[36px] min-h-[36px] md:min-w-0 md:min-h-0 md:w-6 md:h-6 touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-xs)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] md:opacity-0 md:group-hover/sub:opacity-100 md:focus-visible:opacity-100 transition-opacity"
            >
              <CheckSquare className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          <span className="tf-card-meta tf-tabular text-[var(--tf-text-muted)] shrink-0 px-0.5">
            {subGroup.links.length}
          </span>
        </div>
      </div>

      {!isCollapsed && (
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
              duplicateInfo={duplicateMap?.get(link.id) ?? null}
              dropPosition={
                activeDropLinkId === link.id ? activeDropPosition : null
              }
              onUpdateLinkMeta={onUpdateLinkMeta}
              onDelete={onDelete}
              onToggleSelect={onToggleSelectLink}
              onFilterByTag={onFilterByTag}
              onEditLink={onEditLink}
              onJumpToDuplicate={onJumpToDuplicate}
              onCopyUrl={onCopyUrl}
              onOpenAndArchive={onOpenAndArchive}
              onOpenMobileSheet={onOpenMobileSheet}
              onDragOverLink={onDragOverLink}
              onDropOnLink={onDropOnLink}
            />
          ))}
        </div>
      )}
    </div>
  );
});
