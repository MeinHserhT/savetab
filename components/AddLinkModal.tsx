'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  Folder as FolderIcon,
  FolderInput,
  Link2,
  Loader2,
  Pin,
  Plus,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import { IconSwap } from '@/components/IconSwap';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import {
  Folder,
  LinkStatus,
  MAX_LINK_TAGS,
  MAX_TAG_LENGTH,
} from '@/lib/types';
import {
  findCrossFolderDuplicateLinks,
  findDuplicateLinkInFolder,
  validateUserUrlInput,
} from '@/lib/kanban-rules';
import { cleanTrackingUrl } from '@/lib/url-cleaner';
import {
  collectAvailableTags,
  INTERNAL_DEFAULT_TAGS,
} from '@/lib/workspace-search';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';
import { snapshotDataTransfer } from '@/components/kanban/board-drop-utils';
import type { ImportModalPrefill } from '@/components/ChromeTabGroupModal';

interface AddLinkModalProps {
  isOpen: boolean;
  defaultStatus?: LinkStatus;
  defaultFolderId?: string | null;
  onClose: () => void;
  onHandoffToImportModal?: (prefill: ImportModalPrefill) => void;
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
    for (const child of childrenByParent.get(node.id) ?? []) {
      visit(child, depth + 1);
    }
  };
  for (const root of roots) visit(root, 0);
  for (const folder of folders) {
    if (!visited.has(folder.id)) visit(folder, 0);
  }
  return options;
}

function appendTagsFromInput(
  existing: readonly string[],
  rawInput: string
): string[] {
  const parts = rawInput.split(',');
  const seen = new Set(existing.map((tag) => tag.toLowerCase()));
  const next = [...existing];
  for (const part of parts) {
    if (next.length >= MAX_LINK_TAGS) break;
    const trimmed = part.trim().replace(/^#+/, '').trim().slice(0, MAX_TAG_LENGTH);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (INTERNAL_DEFAULT_TAGS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    next.push(trimmed);
  }
  return next;
}

export function AddLinkModal({
  isOpen,
  defaultStatus = LinkStatus.UNREAD,
  defaultFolderId = null,
  onClose,
  onHandoffToImportModal,
}: AddLinkModalProps) {
  const folders = useLinkStore((s) => s.folders);
  const links = useLinkStore((s) => s.links);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const authUser = useLinkStore((s) => s.authUser);
  const addLink = useLinkStore((s) => s.addLink);
  const highlightLink = useLinkStore((s) => s.highlightLink);
  const errorMessage = useLinkStore((s) => s.errorMessage);
  const clearError = useLinkStore((s) => s.clearError);
  const { t } = useLanguageStore();

  const initialFolderId =
    defaultFolderId ?? activeFolderId ?? folders[0]?.id ?? null;

  const [url, setUrl] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(
    initialFolderId
  );
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [pinned, setPinned] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isOpenRef = useRef(isOpen);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleClose = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsSaving(false);
    clearError();
    setValidationError(null);
    setSavedNotice(null);
    setShake(false);
    onClose();
  }, [clearError, onClose]);

  const defaultFolderIdRef = useRef(defaultFolderId);
  const activeFolderIdRef = useRef(activeFolderId);
  const foldersRef = useRef(folders);
  useEffect(() => {
    defaultFolderIdRef.current = defaultFolderId;
    activeFolderIdRef.current = activeFolderId;
    foldersRef.current = folders;
  }, [defaultFolderId, activeFolderId, folders]);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      return;
    }
    setSelectedFolderId(
      defaultFolderIdRef.current ??
        activeFolderIdRef.current ??
        foldersRef.current[0]?.id ??
        null
    );
    setTags([]);
    setTagInput('');
    setPinned(false);
    setSavedNotice(null);
    setValidationError(null);
    clearError();
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, [isOpen, clearError]);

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
  const effectiveFolderId = useMemo(() => {
    if (selectedFolderId && folders.some((f) => f.id === selectedFolderId)) {
      return selectedFolderId;
    }
    return allowNoGroupOption ? null : (folderOptions[0]?.id ?? null);
  }, [selectedFolderId, folders, allowNoGroupOption, folderOptions]);

  const workspaceTags = useMemo(() => collectAvailableTags(links), [links]);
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

  // Live duplicate check against the currently chosen target group and other groups.
  const duplicateState = useMemo(() => {
    const trimmed = url.trim();
    if (!trimmed) return { sameFolder: null, crossFolder: [] as typeof links };
    const cleaned = cleanTrackingUrl(trimmed).url;
    const check = validateUserUrlInput(cleaned);
    if (!check.ok) return { sameFolder: null, crossFolder: [] as typeof links };
    const sameFolder = findDuplicateLinkInFolder(
      check.url,
      effectiveFolderId,
      links,
      folders
    );
    const crossFolder = sameFolder
      ? []
      : findCrossFolderDuplicateLinks(
          check.url,
          effectiveFolderId,
          links,
          folders
        );
    return { sameFolder, crossFolder };
  }, [url, effectiveFolderId, links, folders]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) map.set(f.id, f.name);
    return map;
  }, [folders]);

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  if (!shouldRender) return null;

  const canAddMoreTags = tags.length < MAX_LINK_TAGS;

  const handleCommitTagInput = () => {
    if (!tagInput.trim()) {
      setTagInput('');
      return;
    }
    setTags((prev) => appendTagsFromInput(prev, tagInput));
    setTagInput('');
  };

  const saveUrl = async (
    rawUrl: string,
    opts?: {
      providedTitle?: string;
      keepOpen?: boolean;
      duplicateResolution?: 'copy' | 'move';
    }
  ) => {
    if (isSaving) return;
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setValidationError(t.addModal.errEmptyUrl);
      setShake(true);
      return;
    }

    setIsSaving(true);
    let controller: AbortController | null = null;
    try {
      let urlToSave = trimmed;
      let titleToSave = opts?.providedTitle;
      if (/\s/.test(trimmed)) {
        const { parseTabGroupFromTextOrHtml } = await import(
          '@/lib/tab-group-drop'
        );
        if (!isOpenRef.current) return;
        const parsed = parseTabGroupFromTextOrHtml(trimmed).tabs[0];
        if (parsed?.url) {
          urlToSave = parsed.url;
          if (!titleToSave && parsed.title) {
            titleToSave = parsed.title;
          }
        }
      }

      const cleanedUrl = cleanTrackingUrl(urlToSave).url;
      const validated = validateUserUrlInput(cleanedUrl);
      if (!validated.ok) {
        setValidationError(
          validated.reason === 'empty'
            ? t.addModal.errEmptyUrl
            : validated.reason === 'too-long'
            ? t.storeErrors.urlTooLong
            : t.storeErrors.invalidUrl
        );
        setShake(true);
        return;
      }

      const sameFolderDup = findDuplicateLinkInFolder(
        validated.url,
        effectiveFolderId,
        useLinkStore.getState().links,
        useLinkStore.getState().folders
      );
      if (sameFolderDup) {
        const targetGroupName = effectiveFolderId
          ? folderNameById.get(effectiveFolderId) ?? t.board.defaultSavedGroupName
          : t.board.ungroupedGroupTitle;
        setValidationError(t.duplicates.sameFolderError(targetGroupName));
        setShake(true);
        return;
      }

      const finalTags = tagInput.trim()
        ? appendTagsFromInput(tags, tagInput)
        : tags;

      setValidationError(null);
      setSavedNotice(null);
      clearError();
      abortControllerRef.current?.abort();
      controller = new AbortController();
      abortControllerRef.current = controller;

      const created = await addLink(
        {
          url: validated.url,
          ...(titleToSave ? { title: titleToSave } : {}),
          folder_id: effectiveFolderId,
          tags: finalTags,
          status: defaultStatus,
          pinned,
        },
        {
          signal: controller.signal,
          duplicateResolution: opts?.duplicateResolution ?? 'copy',
        }
      );

      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (controller.signal.aborted || !isOpenRef.current) {
        return;
      }

      if (created) {
        setUrl('');
        setTagInput('');
        setPinned(false);
        if (opts?.keepOpen) {
          setSavedNotice(
            t.addModal.savedAnotherNotice(created.domain || validated.url)
          );
          requestAnimationFrame(() => inputRef.current?.focus());
        } else {
          handleClose();
        }
      } else {
        setShake(true);
      }
    } finally {
      if (controller && abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (mountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveUrl(url);
  };

  const handleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const rawText = e.clipboardData.getData('text/plain');
    const rawHtml = e.clipboardData.getData('text/html');
    if (!rawText && !rawHtml) return;

    const urlTokenCount = rawText.match(/https?:\/\//gi)?.length ?? 0;
    const htmlAnchorCount = rawHtml
      ? rawHtml.match(/<a\b[^>]*href=/gi)?.length ?? 0
      : 0;
    const needsFullParse =
      rawText.length > 512 ||
      /\r?\n/.test(rawText) ||
      urlTokenCount >= 2 ||
      htmlAnchorCount >= 2 ||
      /\s/.test(rawText.trim());

    if (!needsFullParse) {
      const cleaned = cleanTrackingUrl(rawText.trim());
      if (cleaned.changed) {
        e.preventDefault();
        setUrl(cleaned.url.slice(0, 2048));
        if (validationError) setValidationError(null);
        if (errorMessage) clearError();
      }
      return;
    }

    e.preventDefault();
    void (async () => {
      const { parseTabGroupFromTextOrHtml } = await import(
        '@/lib/tab-group-drop'
      );
      if (!isOpenRef.current) return;
      const parsed = parseTabGroupFromTextOrHtml(rawText, rawHtml || undefined);
      if (parsed.tabs.length >= 2 && onHandoffToImportModal) {
        setUrl('');
        onHandoffToImportModal({
          initialText: rawText,
          initialHtml: rawHtml || undefined,
          defaultFolderId:
            effectiveFolderId && effectiveFolderId !== '__ungrouped__'
              ? effectiveFolderId
              : null,
        });
        return;
      }
      if (parsed.tabs.length === 1) {
        setUrl(parsed.tabs[0].url.slice(0, 2048));
        if (validationError) setValidationError(null);
        if (errorMessage) clearError();
        return;
      }
      setUrl(rawText.slice(0, 2048));
    })();
  };

  const handleDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    // Snapshot DataTransfer synchronously before awaiting the dynamic import (browsers clear it after the event turn).
    const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
    const { parseTabGroupFromDataTransferAsync } = await import(
      '@/lib/tab-group-drop'
    );
    if (!isOpenRef.current) return;
    const dropped =
      await parseTabGroupFromDataTransferAsync(dataTransferSnapshot);
    if (!isOpenRef.current) return;
    if (dropped.tabs.length >= 2 && onHandoffToImportModal) {
      setUrl('');
      onHandoffToImportModal({
        initialText: dropped.tabs.map((tab) => tab.url).join('\n'),
        defaultFolderId:
          effectiveFolderId && effectiveFolderId !== '__ungrouped__'
            ? effectiveFolderId
            : null,
      });
      return;
    }
    const droppedTab = dropped.tabs[0];
    if (!droppedTab?.url) {
      setValidationError(t.addModal.errInvalidDrop);
      setShake(true);
      return;
    }
    setUrl(droppedTab.url);
    await saveUrl(droppedTab.url, { providedTitle: droppedTab.title });
  };

  const targetGroupName = effectiveFolderId
    ? folderNameById.get(effectiveFolderId) ?? t.board.defaultSavedGroupName
    : t.board.ungroupedGroupTitle;

  const firstCrossFolderLink = duplicateState.crossFolder[0] ?? null;
  const firstCrossFolderName = firstCrossFolderLink?.folder_id
    ? folderNameById.get(firstCrossFolderLink.folder_id) ??
      t.board.ungroupedGroupTitle
    : t.board.ungroupedGroupTitle;
  const allCrossFolderNames = Array.from(
    new Set(
      duplicateState.crossFolder.map((l) =>
        l.folder_id
          ? folderNameById.get(l.folder_id) ?? t.board.ungroupedGroupTitle
          : t.board.ungroupedGroupTitle
      )
    )
  ).join(', ');

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'add-link-modal-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="add-link-modal"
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
        className={`w-full max-w-lg max-h-[90dvh] flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="shrink-0 px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id="add-link-modal-title"
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <Link2
              className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.addModal.title}</span>
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.addModal.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDragOver) setIsDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setIsDragOver(false);
            }
          }}
          onDrop={handleDrop}
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            <div
              onAnimationEnd={(e) => {
                if (e.animationName === 'tf-shake') setShake(false);
              }}
              className={`space-y-1.5 ${shake ? 'tf-shake' : ''}`}
            >
              <label
                htmlFor="save-link-url"
                className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
              >
                {t.addModal.urlInputLabel}
              </label>
              <input
                ref={inputRef}
                id="save-link-url"
                data-testid="add-link-url-input"
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={2048}
                value={url}
                onPaste={handleInputPaste}
                onChange={(e) => {
                  setUrl(e.target.value.slice(0, 2048));
                  if (validationError) setValidationError(null);
                  if (savedNotice) setSavedNotice(null);
                  if (errorMessage) clearError();
                }}
                placeholder={t.addModal.urlPlaceholder}
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150"
              />
            </div>

            {duplicateState.sameFolder && (
              <div
                role="alert"
                data-testid="add-link-same-folder-dup"
                className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex flex-wrap items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-2 min-w-0 flex-1 font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t.duplicates.sameFolderError(targetGroupName)}</span>
                </span>
                <button
                  type="button"
                  data-testid="add-link-jump-existing-btn"
                  onClick={() => {
                    const targetId = duplicateState.sameFolder!.id;
                    handleClose();
                    highlightLink(targetId);
                  }}
                  className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-danger-border)] bg-[var(--tf-elevated)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-semibold whitespace-nowrap shrink-0"
                >
                  <span>{t.duplicates.jumpToExistingBtn}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {!duplicateState.sameFolder && firstCrossFolderLink && (
              <div
                role="status"
                data-testid="add-link-cross-folder-dup"
                className="p-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-surface)] text-[var(--tf-text)] tf-text-sm space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <Copy
                    className="w-4 h-4 shrink-0 mt-0.5 text-[var(--tf-accent)]"
                    aria-hidden="true"
                  />
                  <span className="leading-snug">
                    {t.duplicates.crossFolderWarning(allCrossFolderNames)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="add-link-dup-copy-btn"
                    disabled={isSaving}
                    onClick={() => {
                      void saveUrl(url, { duplicateResolution: 'copy' });
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium text-[var(--tf-text)] tf-press"
                  >
                    <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.duplicates.addCopyBtn}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="add-link-dup-move-btn"
                    disabled={isSaving}
                    onClick={() => {
                      void saveUrl(url, { duplicateResolution: 'move' });
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] hover:bg-[var(--tf-accent-soft-hover)] tf-text-sm font-semibold text-[var(--tf-accent-text)] tf-press"
                  >
                    <FolderInput
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      {t.duplicates.moveFromGroupBtn(firstCrossFolderName)}
                    </span>
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
              <div className="space-y-1.5">
                <label
                  htmlFor="add-link-folder"
                  className="inline-flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  <FolderIcon
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.addModal.groupLabel}</span>
                </label>
                <select
                  id="add-link-folder"
                  data-testid="add-link-folder-select"
                  value={effectiveFolderId ?? ''}
                  onChange={(e) => setSelectedFolderId(e.target.value || null)}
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

              <button
                type="button"
                role="switch"
                aria-checked={pinned}
                data-testid="add-link-pin-toggle"
                onClick={() => setPinned((prev) => !prev)}
                className={`w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] border flex items-center justify-between gap-2 tf-text-sm font-medium transition-colors tf-press ${
                  pinned
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] font-semibold'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Pin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t.addModal.pinLabel}</span>
                </span>
                {pinned && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="add-link-tags"
                  className="inline-flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  <Tag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t.addModal.tagsLabel}</span>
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
                      className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] tf-text-sm text-[var(--tf-text)]"
                    >
                      <span className="truncate max-w-[160px]">#{tag}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setTags((prev) => prev.filter((item) => item !== tag))
                        }
                        aria-label={t.editModal.removeTagAria(tag)}
                        className="inline-flex items-center justify-center w-6 h-6 md:w-5 md:h-5 rounded-[var(--tf-radius-xs)] text-[var(--tf-text-muted)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] transition-colors"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  id="add-link-tags"
                  data-testid="add-link-tag-input"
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
                    if (e.key === 'Enter' && tagInput.trim()) {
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
                  placeholder={t.addModal.tagsPlaceholder}
                  className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 tf-text-sm bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] disabled:opacity-50 transition-colors"
                />
                <button
                  type="button"
                  disabled={!canAddMoreTags || !tagInput.trim()}
                  onClick={handleCommitTagInput}
                  className="inline-flex items-center justify-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] tf-text-sm font-medium text-[var(--tf-text)] disabled:opacity-50 tf-press shrink-0"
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
                        setTags((prev) => appendTagsFromInput(prev, entry.tag));
                        setTagInput('');
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--tf-border)] bg-[var(--tf-surface)] hover:border-[var(--tf-accent)] hover:text-[var(--tf-accent-text)] tf-card-meta text-[var(--tf-text-secondary)] transition-colors"
                    >
                      <span>#{entry.tag}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <p
              className={`px-3 py-2 rounded-[var(--tf-radius-md)] border tf-text-sm flex items-center gap-2 select-none transition-colors duration-150 ${
                isDragOver
                  ? 'border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)] font-medium'
                  : 'border-transparent bg-[var(--tf-surface)] text-[var(--tf-text-secondary)]'
              }`}
            >
              <Upload
                className={`w-4 h-4 shrink-0 ${
                  isDragOver
                    ? 'text-[var(--tf-accent)]'
                    : 'text-[var(--tf-text-muted)]'
                }`}
                aria-hidden="true"
              />
              <span>
                {isDragOver
                  ? t.addModal.dropActiveHint
                  : t.addModal.dropIdleHint}
              </span>
            </p>

            {savedNotice && (
              <p
                role="status"
                aria-live="polite"
                className="px-3 py-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-success-border)] bg-[var(--tf-success-soft)] text-[var(--tf-success)] tf-text-sm flex items-center gap-2"
              >
                <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{savedNotice}</span>
              </p>
            )}

            {(validationError || errorMessage) && (
              <p
                role="alert"
                className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex items-start gap-2"
              >
                <AlertCircle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{validationError || errorMessage}</span>
              </p>
            )}
          </div>

          <div className="shrink-0 px-5 py-3.5 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              data-testid="add-link-save-another-btn"
              disabled={isSaving || Boolean(duplicateState.sameFolder)}
              onClick={() => {
                void saveUrl(url, { keepOpen: true });
              }}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3.5 py-1.5 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors tf-press disabled:opacity-50 whitespace-nowrap"
            >
              {t.addModal.saveAndAddAnother}
            </button>
            <button
              type="submit"
              data-testid="add-link-save-btn"
              disabled={isSaving || Boolean(duplicateState.sameFolder)}
              aria-busy={isSaving}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 tf-text-sm font-semibold text-[var(--tf-canvas)] bg-[var(--tf-text)] hover:opacity-90 rounded-[var(--tf-radius-md)] transition-opacity duration-150 tf-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <IconSwap
                active={isSaving}
                idle={<Plus className="w-4 h-4" />}
                busy={
                  <Loader2
                    className={`w-4 h-4${isSaving ? ' animate-spin' : ''}`}
                  />
                }
              />
              <span>{isSaving ? t.addModal.saving : t.addModal.save}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
