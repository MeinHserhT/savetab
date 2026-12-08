'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Globe,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Tag,
  X,
} from 'lucide-react';
import { IconSwap } from '@/components/IconSwap';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { fetchScrapedMetadata } from '@/store/link-store-helpers';
import {
  LinkItem,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_TAG_LENGTH,
  ScrapedMetadata,
} from '@/lib/types';
import { toHttpUrlOrEmpty } from '@/lib/kanban-rules';
import { getFaviconCandidates } from '@/lib/tab-ui-helpers';
import { INTERNAL_DEFAULT_TAGS } from '@/lib/workspace-search';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export interface EditLinkModalProps {
  isOpen: boolean;
  link: LinkItem | null;
  onClose: () => void;
}

function extractVisibleTags(tags: readonly string[] | undefined): string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim().slice(0, MAX_TAG_LENGTH);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (INTERNAL_DEFAULT_TAGS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    result.push(trimmed);
    if (result.length >= MAX_LINK_TAGS) break;
  }
  return result;
}

function appendTagsFromInput(
  existing: readonly string[],
  rawInput: string
): string[] {
  const parts = rawInput.split(',');
  if (parts.length === 0) return [...existing];
  const seen = new Set(existing.map((tag) => tag.toLowerCase()));
  const next = [...existing];
  for (const part of parts) {
    if (next.length >= MAX_LINK_TAGS) break;
    const trimmed = part.trim().slice(0, MAX_TAG_LENGTH);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (INTERNAL_DEFAULT_TAGS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    next.push(trimmed);
  }
  return next;
}

export function EditLinkModal({ isOpen, link, onClose }: EditLinkModalProps) {
  const updateLink = useLinkStore((s) => s.updateLink);
  const t = useLanguageStore((s) => s.t);

  const [renderedLink, setRenderedLink] = useState<LinkItem | null>(link);
  const activeLink = link ?? renderedLink;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [draftFavicon, setDraftFavicon] = useState('');
  const [faviconStage, setFaviconStage] = useState(0);
  const [refreshedMeta, setRefreshedMeta] = useState<ScrapedMetadata | null>(
    null
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState<
    'success' | 'failed' | null
  >(null);
  const [isSaving, setIsSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const isOpenRef = useRef(isOpen);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen) {
      refreshAbortRef.current?.abort();
      refreshAbortRef.current = null;
      setIsRefreshing(false);
      return;
    }
    if (!link) return;

    setRenderedLink(link);
    setTitle(link.title);
    setDescription(link.description ?? '');
    setTags(extractVisibleTags(link.tags));
    setTagInput('');
    setDraftFavicon(link.favicon ?? '');
    setFaviconStage(0);
    setRefreshedMeta(null);
    setRefreshStatus(null);
    setValidationError(null);
    setShake(false);
    setIsSaving(false);

    const frame = requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
    return () => {
      cancelAnimationFrame(frame);
      refreshAbortRef.current?.abort();
      refreshAbortRef.current = null;
    };
  }, [isOpen, link]);

  const handleClose = useCallback(() => {
    refreshAbortRef.current?.abort();
    refreshAbortRef.current = null;
    setIsRefreshing(false);
    setValidationError(null);
    setShake(false);
    onClose();
  }, [onClose]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: handleClose,
  });

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  const faviconCandidates = useMemo(
    () =>
      activeLink
        ? getFaviconCandidates(draftFavicon, activeLink.domain, activeLink.url)
        : [],
    [activeLink, draftFavicon]
  );
  const activeFaviconUrl = faviconCandidates[faviconStage] ?? '';
  const safeHref = useMemo(
    () => (activeLink ? toHttpUrlOrEmpty(activeLink.url) : ''),
    [activeLink]
  );

  if (!shouldRender || !activeLink) return null;

  const cleanDomain = (activeLink.domain || '').replace(/^www\./i, '');
  const canAddMoreTags = tags.length < MAX_LINK_TAGS;

  const handleCommitTagInput = () => {
    if (!tagInput.trim()) {
      setTagInput('');
      return;
    }
    setTags((prev) => appendTagsFromInput(prev, tagInput));
    setTagInput('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags((prev) => prev.filter((item) => item !== tagToRemove));
  };

  const handleRefreshMetadata = async () => {
    if (isRefreshing || isSaving) return;
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;

    setIsRefreshing(true);
    setRefreshStatus(null);

    try {
      const metadata = await fetchScrapedMetadata(
        activeLink.url,
        controller.signal
      );
      if (controller.signal.aborted || !isOpenRef.current) return;

      if (metadata) {
        setRefreshedMeta(metadata);
        if (metadata.title && metadata.title.trim()) {
          setTitle(metadata.title.trim().slice(0, MAX_LINK_TITLE_LENGTH));
          if (validationError) setValidationError(null);
        }
        if (typeof metadata.description === 'string') {
          setDescription(
            metadata.description.slice(0, MAX_LINK_DESCRIPTION_LENGTH)
          );
        }
        setDraftFavicon(metadata.favicon ?? '');
        setFaviconStage(0);
        setRefreshStatus('success');
      } else {
        setRefreshStatus('failed');
      }
    } catch {
      if (controller.signal.aborted || !isOpenRef.current) return;
      setRefreshStatus('failed');
    } finally {
      if (refreshAbortRef.current === controller) {
        refreshAbortRef.current = null;
      }
      if (isOpenRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const trimmedTitle = title.trim().slice(0, MAX_LINK_TITLE_LENGTH);
    if (!trimmedTitle) {
      setValidationError(t.editModal.errEmptyTitle);
      setShake(true);
      titleInputRef.current?.focus();
      return;
    }

    const finalVisibleTags = tagInput.trim()
      ? appendTagsFromInput(tags, tagInput)
      : tags;
    const hadInternalDefaultTag = (activeLink.tags ?? []).some((tag) =>
      INTERNAL_DEFAULT_TAGS.has(tag.trim().toLowerCase())
    );
    const persistedTags =
      finalVisibleTags.length > 0
        ? finalVisibleTags
        : hadInternalDefaultTag
        ? ['saved-tab']
        : [];

    setIsSaving(true);
    setValidationError(null);
    try {
      await updateLink(activeLink.id, {
        title: trimmedTitle,
        description: description.trim().slice(0, MAX_LINK_DESCRIPTION_LENGTH),
        tags: persistedTags,
        ...(refreshedMeta
          ? {
              favicon: refreshedMeta.favicon,
              image_url: refreshedMeta.image_url,
              reading_minutes: refreshedMeta.reading_minutes,
              video_duration: refreshedMeta.video_duration ?? null,
              channel_name: refreshedMeta.channel_name ?? null,
              scrape_status: refreshedMeta.scrape_status,
            }
          : {}),
      });
      if (isOpenRef.current) {
        handleClose();
      }
    } finally {
      if (isOpenRef.current) {
        setIsSaving(false);
      }
    }
  };

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'edit-link-modal-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="edit-link-modal"
      data-state={dataState}
      onClick={(e) => {
        if (!isClosing && e.target === e.currentTarget) handleClose();
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-lg rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id="edit-link-modal-title"
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <Pencil
              className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.editModal.dialogTitle}</span>
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.editModal.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 p-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)]">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className="w-7 h-7 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] flex items-center justify-center shrink-0">
                {activeFaviconUrl ? (
                  <img
                    src={activeFaviconUrl}
                    alt=""
                    width={16}
                    height={16}
                    referrerPolicy="no-referrer"
                    onError={() => {
                      setFaviconStage((prev) =>
                        prev < faviconCandidates.length ? prev + 1 : prev
                      );
                    }}
                    className="w-4 h-4 rounded-[var(--tf-radius-xs)] object-contain"
                  />
                ) : (
                  <Globe
                    className="w-4 h-4 text-[var(--tf-text-muted)]"
                    aria-hidden="true"
                  />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="tf-text-sm font-semibold text-[var(--tf-text)] truncate">
                  {cleanDomain || activeLink.domain}
                </p>
                {safeHref ? (
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 max-w-full tf-text-sm text-[var(--tf-text-muted)] hover:text-[var(--tf-accent-text)] transition-colors"
                  >
                    <span className="truncate">{activeLink.url}</span>
                    <ExternalLink
                      className="w-3 h-3 shrink-0"
                      aria-hidden="true"
                    />
                  </a>
                ) : (
                  <p className="tf-text-sm text-[var(--tf-text-muted)] truncate">
                    {activeLink.url}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              data-testid="edit-link-refresh-btn"
              disabled={isRefreshing || isSaving}
              aria-busy={isRefreshing}
              onClick={handleRefreshMetadata}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 tf-press whitespace-nowrap shrink-0"
            >
              <IconSwap
                active={isRefreshing}
                className="w-3.5 h-3.5 shrink-0"
                idle={<RefreshCw className="w-3.5 h-3.5" />}
                busy={
                  <Loader2
                    className={`w-3.5 h-3.5${isRefreshing ? ' animate-spin' : ''}`}
                  />
                }
              />
              <span>
                {isRefreshing
                  ? t.editModal.refreshingMeta
                  : t.editModal.refreshMetaBtn}
              </span>
            </button>
          </div>

          {refreshStatus && (
            <p
              role="status"
              aria-live="polite"
              data-testid="edit-link-refresh-status"
              className={`px-3 py-2 rounded-[var(--tf-radius-md)] border tf-text-sm flex items-center gap-2 ${
                refreshStatus === 'success'
                  ? 'border-[var(--tf-border-strong)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                  : 'border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)]'
              }`}
            >
              {refreshStatus === 'success' ? (
                <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {refreshStatus === 'success'
                  ? t.editModal.refreshSuccess
                  : t.editModal.refreshFailed}
              </span>
            </p>
          )}

          <div
            onAnimationEnd={(e) => {
              if (e.animationName === 'tf-shake') setShake(false);
            }}
            className={`space-y-1.5 ${shake ? 'tf-shake' : ''}`}
          >
            <label
              htmlFor="edit-link-title"
              className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
            >
              {t.editModal.titleLabel}
            </label>
            <input
              ref={titleInputRef}
              id="edit-link-title"
              data-testid="edit-link-title-input"
              type="text"
              required
              maxLength={MAX_LINK_TITLE_LENGTH}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value.slice(0, MAX_LINK_TITLE_LENGTH));
                if (validationError) setValidationError(null);
              }}
              placeholder={t.editModal.titlePlaceholder}
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-link-description"
              className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
            >
              {t.editModal.descriptionLabel}
            </label>
            <textarea
              id="edit-link-description"
              data-testid="edit-link-description-input"
              rows={3}
              maxLength={MAX_LINK_DESCRIPTION_LENGTH}
              value={description}
              onChange={(e) =>
                setDescription(
                  e.target.value.slice(0, MAX_LINK_DESCRIPTION_LENGTH)
                )
              }
              placeholder={t.editModal.descriptionPlaceholder}
              className="w-full px-3 py-2 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150 resize-y min-h-[76px] max-h-40"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="edit-link-tags"
                className="inline-flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
              >
                <Tag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.editModal.tagsLabel}</span>
              </label>
              <span className="tf-text-sm tf-tabular text-[var(--tf-text-muted)]">
                {tags.length}/{MAX_LINK_TAGS}
              </span>
            </div>

            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] tf-text-sm text-[var(--tf-text)] max-w-full"
                  >
                    <span className="truncate max-w-[180px]">{tag}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={t.editModal.removeTagAria(tag)}
                      className="inline-flex items-center justify-center w-6 h-6 md:w-5 md:h-5 rounded-[var(--tf-radius-xs)] text-[var(--tf-text-muted)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] transition-colors shrink-0"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                id="edit-link-tags"
                data-testid="edit-link-tag-input"
                type="text"
                maxLength={MAX_TAG_LENGTH}
                disabled={!canAddMoreTags}
                value={tagInput}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.includes(',')) {
                    const pieces = val.split(',');
                    const trailing = pieces.pop() ?? '';
                    setTags((prev) =>
                      appendTagsFromInput(prev, pieces.join(','))
                    );
                    setTagInput(trailing.slice(0, MAX_TAG_LENGTH));
                  } else {
                    setTagInput(val.slice(0, MAX_TAG_LENGTH));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCommitTagInput();
                  } else if (
                    e.key === 'Backspace' &&
                    !tagInput &&
                    tags.length > 0
                  ) {
                    setTags((prev) => prev.slice(0, -1));
                  }
                }}
                placeholder={t.editModal.tagsPlaceholder}
                className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 tf-text-sm bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] disabled:opacity-50 transition-colors duration-150"
              />
              <button
                type="button"
                disabled={!canAddMoreTags || !tagInput.trim()}
                onClick={handleCommitTagInput}
                className="inline-flex items-center justify-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 tf-press whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.editModal.addTagBtn}</span>
              </button>
            </div>
          </div>

          {validationError && (
            <p
              role="alert"
              className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex items-start gap-2"
            >
              <AlertCircle
                className="w-4 h-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{validationError}</span>
            </p>
          )}

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 ease-out tf-press"
            >
              {t.editModal.cancel}
            </button>
            <button
              type="submit"
              data-testid="edit-link-save-btn"
              disabled={isSaving}
              aria-busy={isSaving}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] transition-opacity duration-150 ease-out tf-press disabled:opacity-50 whitespace-nowrap"
            >
              {isSaving && (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              )}
              <span>{isSaving ? t.editModal.saving : t.editModal.save}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
