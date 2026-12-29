'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  ExternalLink,
  Pin,
  SlidersHorizontal,
} from 'lucide-react';
import { LinkItem, LinkStatus } from '@/lib/types';
import { useLanguageStore } from '@/store/useLanguageStore';

export interface DesktopPreviewRect {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
  placeAbove: boolean;
  instant: boolean;
}

export interface DesktopPreviewPopoverProps {
  previewCardId: string;
  rect: DesktopPreviewRect;
  dataState: 'open' | 'closing';
  isClosing: boolean;
  onAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  link: LinkItem;
  displayTitle: string;
  autoTranslateCjk: boolean;
  domainSubtitle: string;
  readingEstimateText: string | null;
  trimmedDescription: string;
  visibleTags: readonly string[];
  statusBadge: React.ReactNode;
  activePreviewImageUrl: string | null;
  onCoverImageError: () => void;
  onFilterByTag?: (tag: string) => void;
  onCopyUrl?: (url: string) => void;
  onOpenAndArchive?: (link: LinkItem) => void;
  onTogglePin?: () => void;
  onEditLink?: (link: LinkItem) => void;
  onDismiss: () => void;
}

export const DesktopPreviewPopover = React.memo(function DesktopPreviewPopover({
  previewCardId,
  rect,
  dataState,
  isClosing,
  onAnimationEnd,
  popoverRef,
  onMouseEnter,
  onMouseLeave,
  link,
  displayTitle,
  autoTranslateCjk,
  domainSubtitle,
  readingEstimateText,
  trimmedDescription,
  visibleTags,
  statusBadge,
  activePreviewImageUrl,
  onCoverImageError,
  onFilterByTag,
  onCopyUrl,
  onOpenAndArchive,
  onTogglePin,
  onEditLink,
  onDismiss,
}: DesktopPreviewPopoverProps) {
  const t = useLanguageStore((s) => s.t);
  const [copied, setCopied] = useState(false);

  if (typeof document === 'undefined') return null;

  const displayedTags = visibleTags.slice(0, 4);
  const overflowCount = Math.max(0, visibleTags.length - displayedTags.length);
  const isArchived = link.status === LinkStatus.ARCHIVED;

  return createPortal(
    <div
      ref={popoverRef}
      id={previewCardId}
      role="region"
      aria-label={displayTitle}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="chrome-tab-hover-card"
      data-state={dataState}
      onAnimationEnd={onAnimationEnd}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: `${rect.left}px`,
        ...(rect.placeAbove
          ? { bottom: `${rect.bottom}px` }
          : { top: `${rect.top}px` }),
        width: `${rect.width}px`,
        maxHeight: `${rect.maxHeight}px`,
      }}
      className={`z-[120] ${
        isClosing ? 'pointer-events-none' : 'pointer-events-auto'
      } flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop overflow-hidden ${
        isClosing
          ? rect.placeAbove
            ? 'tf-pop-out origin-bottom'
            : 'tf-pop-out origin-top'
          : rect.instant
          ? ''
          : rect.placeAbove
          ? 'tf-pop-in origin-bottom'
          : 'tf-pop-in origin-top'
      }`}
    >
      <div className="px-3 py-2.5 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <p className="tf-text-sm font-semibold text-[var(--tf-text)] whitespace-normal break-words line-clamp-3 min-w-0">
            {displayTitle}
          </p>
          {statusBadge}
        </div>
        {autoTranslateCjk &&
          link.original_title &&
          link.original_title !== displayTitle && (
            <p className="mt-0.5 tf-card-meta text-[var(--tf-text-muted)] line-clamp-2 break-words">
              {link.original_title}
            </p>
          )}
        <div className="mt-1 flex items-center justify-between gap-2 tf-card-meta text-[var(--tf-text-muted)]">
          <span className="truncate">{domainSubtitle}</span>
          {readingEstimateText && (
            <span className="tf-tabular shrink-0">{readingEstimateText}</span>
          )}
        </div>

        {trimmedDescription && (
          <p
            data-testid="hover-preview-note"
            className="mt-1.5 tf-card-title text-[var(--tf-text-secondary)] line-clamp-3 break-words"
          >
            {trimmedDescription}
          </p>
        )}

        {displayedTags.length > 0 && (
          <div
            data-testid="hover-preview-tags"
            className="mt-1.5 flex flex-wrap items-center gap-1"
          >
            {displayedTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => {
                  onDismiss();
                  onFilterByTag?.(tag);
                }}
                className="inline-flex items-center px-1.5 py-[1px] rounded-[var(--tf-radius-xs)] border border-[var(--tf-border)] bg-[var(--tf-surface)] hover:border-[var(--tf-accent)] hover:text-[var(--tf-accent-text)] tf-card-meta font-medium text-[var(--tf-text-secondary)] max-w-[140px] truncate transition-colors"
              >
                #{tag}
              </button>
            ))}
            {overflowCount > 0 && (
              <span className="inline-flex items-center px-1 py-[1px] tf-card-meta font-medium text-[var(--tf-text-muted)] tf-tabular">
                +{overflowCount}
              </span>
            )}
          </div>
        )}
      </div>

      {activePreviewImageUrl && (
        <div
          data-testid="link-og-cover"
          className="relative w-full min-h-0 flex-1 max-h-32 sm:max-h-36 bg-[var(--tf-surface)] border-t border-[var(--tf-border)] overflow-hidden"
        >
          <img
            src={activePreviewImageUrl}
            alt=""
            width={300}
            height={144}
            loading="lazy"
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={onCoverImageError}
            className="w-full h-full object-cover object-top"
          />
        </div>
      )}

      {/* Interactive quick actions strip inside desktop preview */}
      <div className="shrink-0 px-2 py-1.5 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 min-w-0">
          {!isArchived && onOpenAndArchive && (
            <button
              type="button"
              data-testid={`preview-open-archive-${link.id}`}
              onClick={() => {
                onDismiss();
                onOpenAndArchive(link);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[var(--tf-radius-xs)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] tf-card-meta font-medium text-[var(--tf-text)] transition-colors tf-press whitespace-nowrap"
            >
              <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{t.board.openAndArchive}</span>
            </button>
          )}
          {onCopyUrl && (
            <button
              type="button"
              data-testid={`preview-copy-url-${link.id}`}
              onClick={() => {
                onCopyUrl(link.url);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[var(--tf-radius-xs)] border border-[var(--tf-border)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] tf-card-meta font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] transition-colors tf-press whitespace-nowrap"
            >
              {copied ? (
                <Check
                  className="w-3 h-3 text-[var(--tf-success)] shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <Copy className="w-3 h-3 shrink-0" aria-hidden="true" />
              )}
              <span>{copied ? t.board.copiedUrl : t.board.copyUrl}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {onTogglePin && (
            <button
              type="button"
              aria-pressed={Boolean(link.pinned)}
              onClick={() => {
                onTogglePin();
              }}
              title={link.pinned ? t.board.unpinTab : t.board.pinTab}
              aria-label={link.pinned ? t.board.unpinTab : t.board.pinTab}
              className={`w-6 h-6 inline-flex items-center justify-center rounded-[var(--tf-radius-xs)] transition-colors ${
                link.pinned
                  ? 'text-[var(--tf-accent-text)] bg-[var(--tf-accent-soft)]'
                  : 'text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
              }`}
            >
              <Pin className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          {onEditLink && (
            <button
              type="button"
              onClick={() => {
                onDismiss();
                onEditLink(link);
              }}
              title={t.editModal.editLinkTitle}
              aria-label={t.editModal.editLinkAria(displayTitle)}
              className="w-6 h-6 inline-flex items-center justify-center rounded-[var(--tf-radius-xs)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors"
            >
              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
});
