'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Folder as FolderIcon,
  Globe,
  Link2,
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
  Folder,
  LinkItem,
  LinkStatus,
  MAX_LINK_DESCRIPTION_LENGTH,
  MAX_LINK_TAGS,
  MAX_LINK_TITLE_LENGTH,
  MAX_LINK_URL_LENGTH,
  MAX_TAG_LENGTH,
  ScrapedMetadata,
} from '@/lib/types';
import {
  sanitizeFaviconUrl,
  sanitizeImageUrl,
  sanitizeLinkPatch,
  toHttpUrlOrEmpty,
  validateUserUrlInput,
} from '@/lib/kanban-rules';
import { getFaviconCandidates } from '@/lib/tab-ui-helpers';
import { INTERNAL_DEFAULT_TAGS } from '@/lib/workspace-search';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export interface EditLinkModalProps {
  isOpen: boolean;
  link: LinkItem | null;
  onClose: () => void;
}

interface HierarchicalFolderOption {
  id: string;
  label: string;
}

function buildHierarchicalFolderOptions(
  folders: readonly Folder[]
): HierarchicalFolderOption[] {
  if (folders.length === 0) return [];
  const folderIds = new Set(folders.map((f) => f.id));
  const roots: Folder[] = [];
  const childrenByParent = new Map<string, Folder[]>();

  for (const folder of folders) {
    if (
      folder.parent_id &&
      folder.parent_id !== folder.id &&
      folderIds.has(folder.parent_id)
    ) {
      const list = childrenByParent.get(folder.parent_id) ?? [];
      list.push(folder);
      childrenByParent.set(folder.parent_id, list);
    } else {
      roots.push(folder);
    }
  }

  const byOrder = (a: Folder, b: Folder) => a.order_index - b.order_index;
  roots.sort(byOrder);
  for (const list of childrenByParent.values()) {
    list.sort(byOrder);
  }

  const options: HierarchicalFolderOption[] = [];
  const visited = new Set<string>();

  const visit = (node: Folder, depth: number) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const prefix = depth > 0 ? `${'\u00A0\u00A0'.repeat(depth)}↳ ` : '';
    options.push({ id: node.id, label: `${prefix}${node.name}` });
    const children = childrenByParent.get(node.id) ?? [];
    for (const child of children) {
      visit(child, depth + 1);
    }
  };

  for (const root of roots) {
    visit(root, 0);
  }
  for (const folder of folders) {
    if (!visited.has(folder.id)) {
      visit(folder, 0);
    }
  }

  return options;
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

function validateEditableHttpUrl(
  raw: string
): { ok: true; url: string } | { ok: false; reason: 'invalid' | 'too-long' } {
  const trimmed = raw.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    return { ok: false, reason: 'invalid' };
  }
  const check = validateUserUrlInput(trimmed);
  if (!check.ok) {
    return {
      ok: false,
      reason: check.reason === 'too-long' ? 'too-long' : 'invalid',
    };
  }
  return { ok: true, url: check.url };
}

export function EditLinkModal({ isOpen, link, onClose }: EditLinkModalProps) {
  const [renderedLink, setRenderedLink] = useState<LinkItem | null>(link);

  useEffect(() => {
    if (isOpen && link) {
      setRenderedLink(link);
    }
  }, [isOpen, link]);

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  const activeLink = link ?? renderedLink;
  if (!shouldRender || !activeLink) return null;

  return (
    <EditLinkModalBody
      isOpen={isOpen}
      isClosing={isClosing}
      dataState={dataState}
      handleAnimationEnd={handleAnimationEnd}
      link={activeLink}
      onClose={onClose}
    />
  );
}

interface EditLinkModalBodyProps {
  isOpen: boolean;
  isClosing: boolean;
  dataState: 'open' | 'closing';
  handleAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void;
  link: LinkItem;
  onClose: () => void;
}

function EditLinkModalBody({
  isOpen,
  isClosing,
  dataState,
  handleAnimationEnd,
  link,
  onClose,
}: EditLinkModalBodyProps) {
  const updateLink = useLinkStore((s) => s.updateLink);
  const folders = useLinkStore((s) => s.folders);
  const authUser = useLinkStore((s) => s.authUser);
  const autoTranslateCjk = useLinkStore((s) => s.autoTranslateCjk);
  const t = useLanguageStore((s) => s.t);

  const [title, setTitle] = useState(link.title);
  const [url, setUrl] = useState(link.url);
  const [folderId, setFolderId] = useState<string | null>(link.folder_id ?? null);
  const [status, setStatus] = useState<LinkStatus>(
    link.status ?? LinkStatus.UNREAD
  );
  const [description, setDescription] = useState(link.description ?? '');
  const [tags, setTags] = useState<string[]>(() =>
    extractVisibleTags(link.tags)
  );
  const [tagInput, setTagInput] = useState('');
  const [draftFavicon, setDraftFavicon] = useState(link.favicon ?? '');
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
  const [shakeField, setShakeField] = useState<'title' | 'url' | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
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

    setTitle(link.title);
    setUrl(link.url);
    setFolderId(link.folder_id ?? null);
    setStatus(link.status ?? LinkStatus.UNREAD);
    setDescription(link.description ?? '');
    setTags(extractVisibleTags(link.tags));
    setTagInput('');
    setDraftFavicon(link.favicon ?? '');
    setFaviconStage(0);
    setRefreshedMeta(null);
    setRefreshStatus(null);
    setValidationError(null);
    setShakeField(null);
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
    setShakeField(null);
    onClose();
  }, [onClose]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: handleClose,
  });

  const folderOptions = useMemo(
    () => buildHierarchicalFolderOptions(folders),
    [folders]
  );

  const allowNoGroupOption = !authUser || folderOptions.length === 0;

  const effectiveSelectedFolderId = useMemo(() => {
    if (folderId && folders.some((f) => f.id === folderId)) {
      return folderId;
    }
    return allowNoGroupOption ? '' : (folderOptions[0]?.id ?? '');
  }, [folderId, folders, allowNoGroupOption, folderOptions]);

  const previewUrl = useMemo(() => {
    const check = validateEditableHttpUrl(url);
    return check.ok ? check.url : link.url;
  }, [url, link.url]);

  const previewDomain = useMemo(() => {
    try {
      return new URL(previewUrl).hostname.replace(/^www\./i, '');
    } catch {
      return (link.domain || '').replace(/^www\./i, '');
    }
  }, [previewUrl, link.domain]);

  const faviconCandidates = useMemo(
    () => getFaviconCandidates(draftFavicon, previewDomain, previewUrl),
    [draftFavicon, previewDomain, previewUrl]
  );
  const activeFaviconUrl = faviconCandidates[faviconStage] ?? '';
  const safeHref = useMemo(() => toHttpUrlOrEmpty(previewUrl), [previewUrl]);

  const canAddMoreTags = tags.length < MAX_LINK_TAGS;

  const statusOptions = useMemo(
    () =>
      [
        { value: LinkStatus.UNREAD, label: t.filters.unread },
        { value: LinkStatus.READING, label: t.filters.reading },
        { value: LinkStatus.ARCHIVED, label: t.filters.archived },
      ] as const,
    [t.filters.unread, t.filters.reading, t.filters.archived]
  );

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

    const urlCheck = validateEditableHttpUrl(url);
    if (!urlCheck.ok) {
      setValidationError(
        urlCheck.reason === 'too-long'
          ? t.storeErrors.urlTooLong
          : t.editModal.urlInvalid
      );
      setShakeField('url');
      urlInputRef.current?.focus();
      return;
    }

    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;

    setIsRefreshing(true);
    setRefreshStatus(null);
    setValidationError(null);

    try {
      const metadata = await fetchScrapedMetadata(urlCheck.url, {
        signal: controller.signal,
        translateCjk: autoTranslateCjk,
      });
      if (controller.signal.aborted || !isOpenRef.current) return;

      if (metadata) {
        const safeFavicon = sanitizeFaviconUrl(metadata.favicon, '');
        const safeImage = sanitizeImageUrl(metadata.image_url);
        setRefreshedMeta({
          ...metadata,
          favicon: safeFavicon,
          image_url: safeImage,
        });
        if (metadata.title && metadata.title.trim()) {
          setTitle(metadata.title.trim().slice(0, MAX_LINK_TITLE_LENGTH));
          if (validationError) setValidationError(null);
        }
        if (typeof metadata.description === 'string') {
          setDescription(
            metadata.description.slice(0, MAX_LINK_DESCRIPTION_LENGTH)
          );
        }
        setDraftFavicon(safeFavicon);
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
      setShakeField('title');
      titleInputRef.current?.focus();
      return;
    }

    const urlCheck = validateEditableHttpUrl(url);
    if (!urlCheck.ok) {
      setValidationError(
        urlCheck.reason === 'too-long'
          ? t.storeErrors.urlTooLong
          : t.editModal.urlInvalid
      );
      setShakeField('url');
      urlInputRef.current?.focus();
      return;
    }

    const finalVisibleTags = tagInput.trim()
      ? appendTagsFromInput(tags, tagInput)
      : tags;
    const hadInternalDefaultTag = (link.tags ?? []).some((tag) =>
      INTERNAL_DEFAULT_TAGS.has(tag.trim().toLowerCase())
    );
    const persistedTags =
      finalVisibleTags.length > 0
        ? finalVisibleTags
        : hadInternalDefaultTag
        ? ['saved-tab']
        : [];

    const nextFolderId = effectiveSelectedFolderId || null;
    const folderChanged =
      nextFolderId !== (link.folder_id ?? null) &&
      !(Boolean(authUser) && nextFolderId === null);
    const urlChanged = urlCheck.url !== link.url;

    const sanitizedPatch = sanitizeLinkPatch({
      title: trimmedTitle,
      description: description.trim().slice(0, MAX_LINK_DESCRIPTION_LENGTH),
      tags: persistedTags,
      status,
      ...(urlChanged ? { url: urlCheck.url } : {}),
      ...(folderChanged ? { folder_id: nextFolderId } : {}),
      ...(refreshedMeta
        ? {
            favicon: sanitizeFaviconUrl(refreshedMeta.favicon, ''),
            image_url: sanitizeImageUrl(refreshedMeta.image_url),
            reading_minutes: refreshedMeta.reading_minutes,
            video_duration: refreshedMeta.video_duration ?? null,
            channel_name: refreshedMeta.channel_name ?? null,
            scrape_status: refreshedMeta.scrape_status,
          }
        : {}),
    });

    const { domain: _derivedDomain, ...updatePayload } = sanitizedPatch;
    void _derivedDomain;

    setIsSaving(true);
    setValidationError(null);
    try {
      await updateLink(link.id, updatePayload);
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
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-lg max-h-[90dvh] flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="shrink-0 px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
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

        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)]">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-7 h-7 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border)] bg-[var(--tf-card)] flex items-center justify-center shrink-0">
                  {activeFaviconUrl ? (
                    <img
                      src={activeFaviconUrl}
                      alt=""
                      width={16}
                      height={16}
                      loading="lazy"
                      decoding="async"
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
                    {previewDomain || link.domain}
                  </p>
                  {safeHref ? (
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 max-w-full min-h-[44px] md:min-h-0 touch:min-h-[44px] tf-text-sm text-[var(--tf-text-muted)] hover:text-[var(--tf-accent-text)] transition-colors"
                    >
                      <span className="truncate">{previewUrl}</span>
                      <ExternalLink
                        className="w-3 h-3 shrink-0"
                        aria-hidden="true"
                      />
                    </a>
                  ) : (
                    <p className="tf-text-sm text-[var(--tf-text-muted)] truncate">
                      {previewUrl}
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
                if (e.animationName === 'tf-shake') setShakeField(null);
              }}
              className={`space-y-1.5 ${shakeField === 'title' ? 'tf-shake' : ''}`}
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

            <div
              onAnimationEnd={(e) => {
                if (e.animationName === 'tf-shake') setShakeField(null);
              }}
              className={`space-y-1.5 ${shakeField === 'url' ? 'tf-shake' : ''}`}
            >
              <label
                htmlFor="edit-link-url"
                className="inline-flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
              >
                <Link2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.editModal.urlLabel}</span>
              </label>
              <input
                ref={urlInputRef}
                id="edit-link-url"
                data-testid="edit-link-url-input"
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={MAX_LINK_URL_LENGTH}
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value.slice(0, MAX_LINK_URL_LENGTH));
                  if (validationError) setValidationError(null);
                }}
                placeholder="https://example.com"
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="edit-link-folder"
                  className="inline-flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  <FolderIcon
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.editModal.groupLabel}</span>
                </label>
                <select
                  id="edit-link-folder"
                  data-testid="edit-link-folder-select"
                  value={effectiveSelectedFolderId}
                  onChange={(e) => setFolderId(e.target.value || null)}
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] focus:border-[var(--tf-accent)] transition-colors duration-150"
                >
                  {allowNoGroupOption && (
                    <option value="">{t.editModal.noGroupOption}</option>
                  )}
                  {folderOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <span
                  id="edit-link-status-label"
                  className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  {t.editModal.statusLabel}
                </span>
                <div
                  role="group"
                  aria-labelledby="edit-link-status-label"
                  data-testid="edit-link-status-group"
                  className="grid grid-cols-3 gap-1 p-0.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)]"
                >
                  {statusOptions.map((option) => {
                    const isSelected = status === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`edit-link-status-${option.value.toLowerCase()}`}
                        aria-pressed={isSelected}
                        onClick={() => setStatus(option.value)}
                        className={`min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm transition-colors duration-150 tf-press truncate ${
                          isSelected
                            ? 'bg-[var(--tf-elevated)] border border-[var(--tf-border-strong)] font-semibold text-[var(--tf-text)]'
                            : 'border border-transparent font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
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
                      className="inline-flex items-center gap-1 pl-2.5 pr-0.5 md:pr-1 touch:pr-0.5 min-h-[44px] md:min-h-0 touch:min-h-[44px] py-0 md:py-0.5 touch:py-0 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] tf-text-sm text-[var(--tf-text)] max-w-full"
                    >
                      <span className="truncate max-w-[180px]">{tag}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(tag)}
                        aria-label={t.editModal.removeTagAria(tag)}
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-5 md:h-5 touch:min-w-[44px] touch:min-h-[44px] rounded-[var(--tf-radius-xs)] text-[var(--tf-text-muted)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] transition-colors shrink-0"
                      >
                        <X className="w-3.5 h-3.5 md:w-3 md:h-3 touch:w-3.5 touch:h-3.5" aria-hidden="true" />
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
          </div>

          {validationError && (
            <div className="shrink-0 px-5 pt-2.5 pb-1 border-t border-[var(--tf-border)] bg-[var(--tf-surface)]">
              <p
                role="alert"
                data-testid="edit-link-validation-error"
                className="p-2.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex items-start gap-2"
              >
                <AlertCircle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{validationError}</span>
              </p>
            </div>
          )}

          <div
            className={`shrink-0 px-5 py-3.5 bg-[var(--tf-surface)] flex items-center justify-end gap-2 ${
              validationError ? '' : 'border-t border-[var(--tf-border)]'
            }`}
          >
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
                <Loader2
                  className="w-4 h-4 animate-spin shrink-0"
                  aria-hidden="true"
                />
              )}
              <span>{isSaving ? t.editModal.saving : t.editModal.save}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

