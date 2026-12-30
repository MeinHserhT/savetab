'use client';

import React, { useMemo } from 'react';
import { SlidersHorizontal, Tag, X } from 'lucide-react';
import type { AvailableTagEntry } from '@/lib/workspace-search';
import {
  type BoardTagFilterMode,
  normalizeTagFilterList,
} from '@/lib/tab-ui-helpers';
import { useLanguageStore } from '@/store/useLanguageStore';

export interface TagExplorerBarProps {
  tags: readonly AvailableTagEntry[];
  activeTags: readonly string[];
  tagFilterMode: BoardTagFilterMode;
  onToggleTag: (tag: string) => void;
  onTagFilterModeChange: (mode: BoardTagFilterMode) => void;
  onOpenTagManager?: () => void;
  onClose: () => void;
}

export const TagExplorerBar = React.memo(function TagExplorerBar({
  tags,
  activeTags,
  tagFilterMode,
  onToggleTag,
  onTagFilterModeChange,
  onOpenTagManager,
  onClose,
}: TagExplorerBarProps) {
  const t = useLanguageStore((s) => s.t);
  const activeKeySet = useMemo(
    () =>
      new Set(normalizeTagFilterList(activeTags).map((tag) => tag.toLowerCase())),
    [activeTags]
  );
  const showMatchModeSwitch = activeKeySet.size >= 2;

  return (
    <div
      role="region"
      aria-label={t.filters.tagsExplorerAria}
      data-testid="tag-explorer-bar"
      className="relative z-10 px-3 sm:px-4 lg:px-6 py-2 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]/90 flex flex-wrap md:flex-nowrap items-center gap-2 shrink-0"
    >
      <Tag
        className="w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0"
        aria-hidden="true"
      />
      {showMatchModeSwitch && (
        <div
          role="group"
          aria-label={t.filters.tagModeAria}
          data-testid="tag-explorer-mode-switch"
          className="inline-flex items-center p-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-canvas)] shrink-0"
        >
          <button
            type="button"
            data-testid="tag-mode-all-btn"
            aria-pressed={tagFilterMode === 'all'}
            onClick={() => onTagFilterModeChange('all')}
            className={`min-h-[44px] md:min-h-[24px] touch:min-h-[44px] px-2 rounded-[var(--tf-radius-xs)] tf-card-meta font-semibold transition-colors whitespace-nowrap ${
              tagFilterMode === 'all'
                ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)]'
                : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)]'
            }`}
          >
            {t.filters.tagModeAll}
          </button>
          <button
            type="button"
            data-testid="tag-mode-any-btn"
            aria-pressed={tagFilterMode === 'any'}
            onClick={() => onTagFilterModeChange('any')}
            className={`min-h-[44px] md:min-h-[24px] touch:min-h-[44px] px-2 rounded-[var(--tf-radius-xs)] tf-card-meta font-semibold transition-colors whitespace-nowrap ${
              tagFilterMode === 'any'
                ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)]'
                : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)]'
            }`}
          >
            {t.filters.tagModeAny}
          </button>
        </div>
      )}
      {tags.length === 0 ? (
        <span className="tf-text-sm text-[var(--tf-text-muted)]">
          {t.filters.noTagsYet}
        </span>
      ) : (
        <div className="order-last md:order-none w-full md:w-auto flex items-center gap-1.5 min-w-0 md:flex-1 overflow-x-auto pb-0.5 md:pb-0">
          {tags.map((entry) => {
            const isSelected = activeKeySet.has(entry.normalized);
            return (
              <button
                key={entry.normalized}
                type="button"
                data-testid={`tag-explorer-chip-${entry.normalized}`}
                aria-pressed={isSelected}
                onClick={() => onToggleTag(entry.tag)}
                className={`inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-full border tf-card-meta font-medium whitespace-nowrap shrink-0 transition-colors tf-press ${
                  isSelected
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] font-semibold'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)]'
                }`}
              >
                <span>#{entry.tag}</span>
                <span className="tf-tabular opacity-75">{entry.count}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="ml-auto md:ml-0 flex items-center gap-1.5 shrink-0">
        {onOpenTagManager && (
          <button
            type="button"
            data-testid="tag-explorer-manage-btn"
            onClick={onOpenTagManager}
            className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-card-meta font-medium whitespace-nowrap shrink-0 transition-colors tf-press"
          >
            <SlidersHorizontal className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{t.filters.manageTagsBtn}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={t.board.dismissNoticeAria}
          className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors shrink-0"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});
