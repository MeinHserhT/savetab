'use client';

import React, { useCallback, useMemo } from 'react';
import { Plus, Tag, X } from 'lucide-react';
import { useLanguageStore } from '@/store/useLanguageStore';
import { MAX_LINK_TAGS, MAX_TAG_LENGTH } from '@/lib/types';
import { truncateUtf8 } from '@/lib/kanban-rules';
import {
  type AvailableTagEntry,
  INTERNAL_DEFAULT_TAGS,
} from '@/lib/workspace-search';

/**
 * Splits comma-separated input, strips leading `#`, enforces the UTF-8 byte cap
 * (`MAX_TAG_LENGTH`), skips internal/duplicate tags, and caps total tags at `MAX_LINK_TAGS`.
 */
export function appendTagsFromInput(
  existing: string[],
  rawInput: string
): string[] {
  const parts = rawInput.split(',');
  const seen = new Set(existing.map((tag) => tag.toLowerCase()));
  let next: string[] | null = null;
  for (const part of parts) {
    const currentLen = next ? next.length : existing.length;
    if (currentLen >= MAX_LINK_TAGS) break;
    const cleaned = truncateUtf8(
      part.trim().replace(/^#+/, '').trim(),
      MAX_TAG_LENGTH
    ).trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (INTERNAL_DEFAULT_TAGS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    if (!next) next = [...existing];
    next.push(cleaned);
  }
  return next ?? existing;
}

export interface TagEditorFieldProps {
  id: string;
  inputTestId?: string;
  label: string;
  placeholder: string;
  tags: string[];
  tagInput: string;
  workspaceTags: readonly AvailableTagEntry[];
  onTagsChange: React.Dispatch<React.SetStateAction<string[]>>;
  onTagInputChange: (value: string) => void;
  /** When true, pressing Enter with an empty tag input lets the enclosing form submit. */
  allowEnterSubmitWhenEmpty?: boolean;
  showCount?: boolean;
}

export const TagEditorField = React.memo(function TagEditorField({
  id,
  inputTestId,
  label,
  placeholder,
  tags,
  tagInput,
  workspaceTags,
  onTagsChange,
  onTagInputChange,
  allowEnterSubmitWhenEmpty = false,
  showCount = true,
}: TagEditorFieldProps) {
  const t = useLanguageStore((s) => s.t);
  const canAddMoreTags = tags.length < MAX_LINK_TAGS;

  const tagSuggestions = useMemo(() => {
    const existingSet = new Set(tags.map((item) => item.toLowerCase()));
    const query = tagInput.trim().replace(/^#+/, '').toLowerCase();
    return workspaceTags
      .filter(
        (entry) =>
          !existingSet.has(entry.normalized) &&
          (!query || entry.normalized.includes(query))
      )
      .slice(0, 6);
  }, [workspaceTags, tags, tagInput]);

  const handleCommitTagInput = useCallback(() => {
    if (!tagInput.trim()) {
      onTagInputChange('');
      return;
    }
    onTagsChange((prev) => appendTagsFromInput(prev, tagInput));
    onTagInputChange('');
  }, [tagInput, onTagsChange, onTagInputChange]);

  const handleRemoveTag = useCallback(
    (tagToRemove: string) => {
      onTagsChange((prev) => prev.filter((item) => item !== tagToRemove));
    },
    [onTagsChange]
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="inline-flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
        >
          <Tag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </label>
        {showCount && (
          <span className="tf-text-sm tf-tabular text-[var(--tf-text-muted)]">
            {tags.length}/{MAX_LINK_TAGS}
          </span>
        )}
      </div>

      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 pl-2.5 pr-0.5 md:pr-1 touch:pr-0.5 min-h-[44px] md:min-h-0 touch:min-h-[44px] py-0 md:py-0.5 touch:py-0 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] tf-text-sm text-[var(--tf-text)] max-w-full"
            >
              <span className="truncate max-w-[180px]">#{tag}</span>
              <button
                type="button"
                onClick={() => handleRemoveTag(tag)}
                aria-label={t.editModal.removeTagAria(tag)}
                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-5 md:h-5 touch:min-w-[44px] touch:min-h-[44px] rounded-[var(--tf-radius-xs)] text-[var(--tf-text-muted)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] transition-colors shrink-0"
              >
                <X
                  className="w-3.5 h-3.5 md:w-3 md:h-3 touch:w-3.5 touch:h-3.5"
                  aria-hidden="true"
                />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          id={id}
          data-testid={inputTestId}
          type="text"
          disabled={!canAddMoreTags}
          value={tagInput}
          onChange={(e) => {
            const val = e.target.value;
            if (val.includes(',')) {
              const pieces = val.split(',');
              const trailing = pieces.pop() ?? '';
              const committed = pieces.join(',');
              if (committed.trim()) {
                onTagsChange((prev) => appendTagsFromInput(prev, committed));
              }
              onTagInputChange(truncateUtf8(trailing, MAX_TAG_LENGTH));
            } else {
              onTagInputChange(truncateUtf8(val, MAX_TAG_LENGTH));
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === ',') {
              e.preventDefault();
              handleCommitTagInput();
            } else if (e.key === 'Enter') {
              if (tagInput.trim() || !allowEnterSubmitWhenEmpty) {
                e.preventDefault();
                handleCommitTagInput();
              }
            } else if (e.key === 'Backspace' && !tagInput && tags.length > 0) {
              onTagsChange((prev) => prev.slice(0, -1));
            }
          }}
          placeholder={placeholder}
          className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 tf-text-sm bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] disabled:opacity-50 transition-colors duration-150"
        />
        <button
          type="button"
          disabled={!canAddMoreTags || !tagInput.trim()}
          onClick={handleCommitTagInput}
          aria-label={t.editModal.addTagBtn}
          className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 tf-press whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.editModal.addTagBtn}</span>
        </button>
      </div>

      {canAddMoreTags && tagSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {tagSuggestions.map((entry) => (
            <button
              key={entry.normalized}
              type="button"
              onClick={() => {
                onTagsChange((prev) => appendTagsFromInput(prev, entry.tag));
                onTagInputChange('');
              }}
              className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] px-3 md:px-2 touch:px-3 py-1 md:py-0.5 touch:py-1 rounded-full border border-[var(--tf-border)] bg-[var(--tf-surface)] hover:border-[var(--tf-accent)] hover:text-[var(--tf-accent-text)] tf-card-meta text-[var(--tf-text-secondary)] transition-colors tf-press"
            >
              <span>#{entry.tag}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
