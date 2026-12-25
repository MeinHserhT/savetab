'use client';

import React from 'react';
import { Tag, X } from 'lucide-react';
import type { AvailableTagEntry } from '@/lib/workspace-search';
import { normalizeTagFilterKey } from '@/lib/tab-ui-helpers';
import { useLanguageStore } from '@/store/useLanguageStore';

export interface TagExplorerBarProps {
  tags: readonly AvailableTagEntry[];
  activeTagFilter: string | null;
  onSelectTag: (tag: string | null) => void;
  onClose: () => void;
}

export const TagExplorerBar = React.memo(function TagExplorerBar({
  tags,
  activeTagFilter,
  onSelectTag,
  onClose,
}: TagExplorerBarProps) {
  const t = useLanguageStore((s) => s.t);
  const activeKey = normalizeTagFilterKey(activeTagFilter);

  return (
    <div
      role="region"
      aria-label={t.filters.tagsExplorerAria}
      data-testid="tag-explorer-bar"
      className="relative z-10 px-3 sm:px-4 lg:px-6 py-2 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]/90 flex items-center gap-2 overflow-x-auto shrink-0"
    >
      <Tag
        className="w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0"
        aria-hidden="true"
      />
      {tags.length === 0 ? (
        <span className="tf-text-sm text-[var(--tf-text-muted)]">
          {t.filters.noTagsYet}
        </span>
      ) : (
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto">
          {tags.map((entry) => {
            const isSelected = Boolean(activeKey) && entry.normalized === activeKey;
            return (
              <button
                key={entry.normalized}
                type="button"
                data-testid={`tag-explorer-chip-${entry.normalized}`}
                aria-pressed={isSelected}
                onClick={() => onSelectTag(isSelected ? null : entry.tag)}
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
      <button
        type="button"
        onClick={onClose}
        aria-label={t.board.dismissNoticeAria}
        className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
});
