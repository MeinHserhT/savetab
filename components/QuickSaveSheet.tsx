'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  Folder as FolderIcon,
  FolderInput,
  Globe,
  Link2,
  Loader2,
  Pin,
  Plus,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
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
  findExistingGroupForLinkSource,
  normalizeLinkUrlKey,
} from '@/lib/kanban-rules';
import { pickNextTabGroupColor } from '@/lib/tab-ui-helpers';
import {
  collectAvailableTags,
  INTERNAL_DEFAULT_TAGS,
} from '@/lib/workspace-search';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export interface QuickSaveItem {
  url: string;
  title?: string;
}

export interface QuickSavePayload {
  items: QuickSaveItem[];
  isPopupMode: boolean;
}

export interface QuickSaveSheetProps {
  isOpen: boolean;
  payload: QuickSavePayload | null;
  onClose: (restoreFocus?: boolean) => void;
  onSaved?: (summaryLabel: string) => void;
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
  const visit = (node: Folder, ancestorPath: string) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const fullPath = ancestorPath ? `${ancestorPath} / ${node.name}` : node.name;
    options.push({ id: node.id, label: fullPath });
    for (const child of childrenByParent.get(node.id) ?? []) {
      visit(child, fullPath);
    }
  };

  for (const root of roots) visit(root, '');
  for (const folder of folders) {
    if (!visited.has(folder.id)) visit(folder, '');
  }
  return options;
}

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

function appendTagsFromInput(current: string[], raw: string): string[] {
  const parts = raw
    .split(',')
    .map((part) => part.trim().replace(/^#+/, '').trim())
    .filter(Boolean);
  if (parts.length === 0) return current;
  const next = [...current];
  const seen = new Set(next.map((tag) => tag.toLowerCase()));
  for (const part of parts) {
    if (next.length >= MAX_LINK_TAGS) break;
    const clipped = part.slice(0, MAX_TAG_LENGTH).trim();
    const key = clipped.toLowerCase();
    if (!key || INTERNAL_DEFAULT_TAGS.has(key) || seen.has(key)) continue;
    seen.add(key);
    next.push(clipped);
  }
  return next;
}

export function QuickSaveSheet({
  isOpen,
  payload,
  onClose,
  onSaved,
}: QuickSaveSheetProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const addLink = useLinkStore((s) => s.addLink);
  const addLinksBatchToFolder = useLinkStore((s) => s.addLinksBatchToFolder);
  const createFolderWithLinks = useLinkStore((s) => s.createFolderWithLinks);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const updateLink = useLinkStore((s) => s.updateLink);
  const highlightLink = useLinkStore((s) => s.highlightLink);
  const { t } = useLanguageStore();

  const items = useMemo(() => payload?.items ?? [], [payload]);
  const isPopupMode = Boolean(payload?.isPopupMode);
  const isMulti = items.length > 1;
  const firstItem = items[0] ?? null;

  const folderOptions = useMemo(
    () => buildHierarchicalFolderOptions(folders),
    [folders]
  );

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) map.set(f.id, f.name);
    return map;
  }, [folders]);

  const suggestedFolderId = useMemo(() => {
    if (!firstItem) return null;
    const domain = extractDomain(firstItem.url);
    return findExistingGroupForLinkSource(
      {
        id: '__quick_save_candidate__',
        url: firstItem.url,
        domain,
        channel_name: null,
        description: '',
      },
      links,
      folders
    );
  }, [firstItem, links, folders]);

  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [pinned, setPinned] = useState(false);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(
    () => new Set()
  );
  const [autoClosePopup, setAutoClosePopup] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [closingStatus, setClosingStatus] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const saveBtnRef = useRef<HTMLButtonElement>(null);
  const closeTimersRef = useRef<number[]>([]);

  const clearCloseTimers = useCallback(() => {
    for (const timer of closeTimersRef.current) {
      window.clearTimeout(timer);
    }
    closeTimersRef.current = [];
  }, []);

  useEffect(() => () => clearCloseTimers(), [clearCloseTimers]);

  useEffect(() => {
    if (!isOpen || !payload) return;
    clearCloseTimers();
    const defaultFolder =
      suggestedFolderId ??
      (activeFolderId && folders.some((f) => f.id === activeFolderId)
        ? activeFolderId
        : null) ??
      folderOptions[0]?.id ??
      null;
    setSelectedFolderId(defaultFolder);
    setTags([]);
    setTagInput('');
    setPinned(false);
    setSelectedUrls(new Set(payload.items.map((item) => item.url)));
    setAutoClosePopup(payload.isPopupMode);
    setIsSaving(false);
    setError('');
    setClosingStatus(null);
    const frame = requestAnimationFrame(() => {
      saveBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [
    isOpen,
    payload,
    suggestedFolderId,
    activeFolderId,
    folders,
    folderOptions,
    clearCloseTimers,
  ]);

  const handleClose = useCallback(() => {
    if (isSaving) return;
    clearCloseTimers();
    onClose(true);
  }, [isSaving, clearCloseTimers, onClose]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: handleClose,
  });

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen && Boolean(payload), 140);

  const effectiveFolderId = useMemo(() => {
    if (selectedFolderId && folders.some((f) => f.id === selectedFolderId)) {
      return selectedFolderId;
    }
    return folderOptions[0]?.id ?? null;
  }, [selectedFolderId, folders, folderOptions]);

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

  // Live duplicate check for single-URL mode
  const singleDuplicateState = useMemo(() => {
    if (isMulti || !firstItem) {
      return { sameFolder: null, crossFolder: [] as typeof links };
    }
    const sameFolder = findDuplicateLinkInFolder(
      firstItem.url,
      effectiveFolderId,
      links,
      folders
    );
    const crossFolder = sameFolder
      ? []
      : findCrossFolderDuplicateLinks(
          firstItem.url,
          effectiveFolderId,
          links,
          folders
        );
    return { sameFolder, crossFolder };
  }, [isMulti, firstItem, effectiveFolderId, links, folders]);

  // Multi-URL mode: track which URLs already exist in the selected target folder
  const sameFolderExistingUrlKeys = useMemo(() => {
    if (!isMulti || !effectiveFolderId) return new Set<string>();
    const keys = new Set<string>();
    for (const item of items) {
      if (findDuplicateLinkInFolder(item.url, effectiveFolderId, links, folders)) {
        const key = normalizeLinkUrlKey(item.url);
        if (key) keys.add(key);
      }
    }
    return keys;
  }, [isMulti, effectiveFolderId, items, links, folders]);

  if (!shouldRender || !payload) return null;

  const canAddMoreTags = tags.length < MAX_LINK_TAGS;

  const handleCommitTagInput = () => {
    if (!tagInput.trim()) {
      setTagInput('');
      return;
    }
    setTags((prev) => appendTagsFromInput(prev, tagInput));
    setTagInput('');
  };

  const finishSaveFlow = (summaryLabel: string) => {
    if (isPopupMode && autoClosePopup && typeof window !== 'undefined') {
      setClosingStatus(t.quickSave.savedAndClosing);
      const t1 = window.setTimeout(() => {
        try {
          window.close();
        } catch {
          // Browser may block window.close(); fallback toast handles it below.
        }
      }, 400);
      const t2 = window.setTimeout(() => {
        onSaved?.(t.quickSave.savedFallbackNotice);
        onClose(false);
      }, 1050);
      closeTimersRef.current.push(t1, t2);
      return;
    }
    onSaved?.(summaryLabel);
    onClose(true);
  };

  const handleSaveSingle = async (resolution: 'copy' | 'move' = 'copy') => {
    if (isSaving || !firstItem) return;
    setError('');
    const finalTags = tagInput.trim()
      ? appendTagsFromInput(tags, tagInput)
      : tags;

    if (singleDuplicateState.sameFolder) {
      const folderName =
        (effectiveFolderId ? folderNameById.get(effectiveFolderId) : null) ??
        t.board.ungroupedGroupTitle;
      setError(t.duplicates.sameFolderError(folderName));
      return;
    }

    setIsSaving(true);
    try {
      if (
        resolution === 'move' &&
        singleDuplicateState.crossFolder.length > 0 &&
        effectiveFolderId
      ) {
        const existing = singleDuplicateState.crossFolder[0];
        const mergedTags = Array.from(
          new Set([...(existing.tags ?? []), ...finalTags])
        ).slice(0, MAX_LINK_TAGS);
        await updateLink(existing.id, {
          folder_id: effectiveFolderId,
          tags: mergedTags,
          ...(pinned ? { pinned: true } : {}),
        });
        const targetFolder = folders.find((f) => f.id === effectiveFolderId);
        if (targetFolder?.collapsed) {
          void updateFolder(targetFolder.id, { collapsed: false });
        }
        highlightLink(existing.id);
        finishSaveFlow(existing.title || firstItem.title || existing.domain);
        return;
      }

      if (effectiveFolderId) {
        const saved = await addLink({
          url: firstItem.url,
          folder_id: effectiveFolderId,
          status: LinkStatus.UNREAD,
          ...(firstItem.title ? { title: firstItem.title } : {}),
          tags: finalTags,
          pinned,
        });
        if (!saved) {
          setError(t.storeErrors.addFailed);
          return;
        }
        const targetFolder = folders.find((f) => f.id === effectiveFolderId);
        if (targetFolder?.collapsed) {
          void updateFolder(targetFolder.id, { collapsed: false });
        }
        highlightLink(saved.id);
        finishSaveFlow(saved.title || firstItem.title || saved.domain);
        return;
      }

      // Workspace has no folders yet: create a default saved group with this tab.
      const created = await createFolderWithLinks({
        name: t.board.defaultSavedGroupName,
        color: pickNextTabGroupColor(folders.length),
        tabs: [
          {
            url: firstItem.url,
            ...(firstItem.title ? { title: firstItem.title } : {}),
            tags: finalTags,
          },
        ],
        focusInlineRename: false,
      });
      if (!created) {
        setError(t.storeErrors.addFailed);
        return;
      }
      const latestLinks = useLinkStore.getState().links;
      const savedLink = latestLinks.find((l) => l.folder_id === created.id);
      if (savedLink) {
        if (pinned) {
          void updateLink(savedLink.id, { pinned: true });
        }
        highlightLink(savedLink.id);
      }
      finishSaveFlow(
        savedLink?.title || firstItem.title || extractDomain(firstItem.url)
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveMulti = async () => {
    if (isSaving) return;
    setError('');
    const finalTags = tagInput.trim()
      ? appendTagsFromInput(tags, tagInput)
      : tags;
    const chosen = items.filter((item) => selectedUrls.has(item.url));
    if (chosen.length === 0) {
      setError(t.quickSave.noUrlsSelected);
      return;
    }

    setIsSaving(true);
    try {
      if (effectiveFolderId) {
        const result = await addLinksBatchToFolder(
          effectiveFolderId,
          chosen.map((item) => ({
            url: item.url,
            ...(item.title ? { title: item.title } : {}),
            tags: finalTags,
            status: LinkStatus.UNREAD,
          }))
        );
        const targetFolder = folders.find((f) => f.id === effectiveFolderId);
        if (targetFolder?.collapsed) {
          void updateFolder(targetFolder.id, { collapsed: false });
        }
        if (result.added[0]) {
          highlightLink(result.added[0].id);
        }
        const label =
          result.added.length === 1
            ? result.added[0].title || result.added[0].domain
            : `${result.added.length} tabs`;
        finishSaveFlow(label);
        return;
      }

      const created = await createFolderWithLinks({
        name: t.board.defaultSavedGroupName,
        color: pickNextTabGroupColor(folders.length),
        tabs: chosen.map((item) => ({
          url: item.url,
          ...(item.title ? { title: item.title } : {}),
          tags: finalTags,
        })),
        focusInlineRename: false,
      });
      if (!created) {
        setError(t.storeErrors.addFailed);
        return;
      }
      finishSaveFlow(`${chosen.length} tabs`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleJumpToExisting = (linkId: string) => {
    highlightLink(linkId);
    onClose(true);
  };

  const suggestedFolderName = suggestedFolderId
    ? folderNameById.get(suggestedFolderId) ?? null
    : null;
  const selectedCount = items.filter((item) => selectedUrls.has(item.url)).length;
  const allSelected = items.length > 0 && selectedCount === items.length;
  const crossFolderNames = singleDuplicateState.crossFolder
    .map((dup) =>
      dup.folder_id
        ? folderNameById.get(dup.folder_id) ?? t.board.ungroupedGroupTitle
        : t.board.ungroupedGroupTitle
    )
    .filter((name, idx, arr) => arr.indexOf(name) === idx);
  const firstCrossFolderName = crossFolderNames[0] ?? t.board.ungroupedGroupTitle;

  return (
    <div
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      data-state={dataState}
      onAnimationEnd={handleAnimationEnd}
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/55 backdrop-blur-[2px] ${
        isClosing ? 'tf-backdrop-out' : 'tf-backdrop-in'
      }`}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-save-sheet-title"
        data-testid="quick-save-sheet"
        data-state={dataState}
        className={`w-full sm:max-w-md max-h-[92dvh] flex flex-col rounded-t-[var(--tf-radius-xl)] sm:rounded-[var(--tf-radius-xl)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--tf-border)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-[var(--tf-radius-md)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] inline-flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4" aria-hidden="true" />
            </span>
            <h2
              id="quick-save-sheet-title"
              className="tf-text-title font-semibold text-[var(--tf-text)] truncate"
            >
              {isMulti ? t.quickSave.multiTitle(items.length) : t.quickSave.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.quickSave.closeAria}
            className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] inline-flex items-center justify-center rounded-[var(--tf-radius-md)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {/* Read-only URL / link preview (NO manual title or note inputs) */}
          {!isMulti && firstItem ? (
            <div
              data-testid="quick-save-preview"
              className="p-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] space-y-1"
            >
              <div className="flex items-start gap-2 min-w-0">
                <Globe
                  className="w-4 h-4 mt-0.5 text-[var(--tf-text-muted)] shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className="tf-text-body font-semibold text-[var(--tf-text)] line-clamp-2 break-words">
                    {firstItem.title || extractDomain(firstItem.url)}
                  </p>
                  <p className="tf-card-meta text-[var(--tf-text-muted)] truncate mt-0.5">
                    {firstItem.url}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2 tf-text-sm font-medium text-[var(--tf-text-secondary)] cursor-pointer min-h-[44px] md:min-h-0">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedUrls(new Set(items.map((item) => item.url)));
                      } else {
                        setSelectedUrls(new Set());
                      }
                    }}
                    className="w-4 h-4 accent-[var(--tf-accent)] rounded"
                  />
                  <span>
                    {t.quickSave.selectAllLabel} ({selectedCount}/{items.length})
                  </span>
                </label>
              </div>
              <div className="max-h-44 overflow-y-auto rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] divide-y divide-[var(--tf-border)]">
                {items.map((item) => {
                  const isChecked = selectedUrls.has(item.url);
                  const urlKey = normalizeLinkUrlKey(item.url);
                  const isDupInTarget = Boolean(
                    urlKey && sameFolderExistingUrlKeys.has(urlKey)
                  );
                  return (
                    <label
                      key={item.url}
                      className="flex items-start gap-2.5 px-2.5 py-2 cursor-pointer hover:bg-[var(--tf-card-hover)] transition-colors"
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          setSelectedUrls((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(item.url);
                            else next.delete(item.url);
                            return next;
                          });
                        }}
                        className="mt-1 w-4 h-4 accent-[var(--tf-accent)] rounded shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block tf-text-sm font-medium text-[var(--tf-text)] truncate">
                          {item.title || extractDomain(item.url)}
                        </span>
                        <span className="block tf-card-meta text-[var(--tf-text-muted)] truncate">
                          {item.url}
                        </span>
                      </span>
                      {isDupInTarget && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--tf-surface)] border border-[var(--tf-border-control)] tf-card-meta text-[var(--tf-text-muted)] shrink-0">
                          {t.filters.filterDuplicates}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Folder picker with smart auto-suggestion */}
          <div className="space-y-1.5">
            <label
              htmlFor="quick-save-folder-select"
              className="flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
            >
              <FolderIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.addModal.groupLabel}</span>
            </label>
            {folderOptions.length > 0 ? (
              <select
                id="quick-save-folder-select"
                data-testid="quick-save-folder-select"
                value={effectiveFolderId ?? ''}
                onChange={(e) => {
                  setSelectedFolderId(e.target.value || null);
                  setError('');
                }}
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] tf-text-sm focus:border-[var(--tf-accent)] outline-none transition-colors"
              >
                {folderOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ) : (
              <p className="px-3 py-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] tf-text-sm text-[var(--tf-text-secondary)]">
                {t.board.defaultSavedGroupName}
              </p>
            )}
            {suggestedFolderName && selectedFolderId === suggestedFolderId && (
              <p className="inline-flex items-center gap-1 tf-card-meta text-[var(--tf-accent-text)]">
                <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{t.quickSave.autoSuggestedHint(suggestedFolderName)}</span>
              </p>
            )}
          </div>

          {/* Single-URL duplicate feedback */}
          {!isMulti && singleDuplicateState.sameFolder && (
            <div
              role="alert"
              data-testid="quick-save-same-folder-dup"
              className="p-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] space-y-2"
            >
              <div className="flex items-start gap-2 tf-text-sm">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {t.duplicates.sameFolderError(
                    (effectiveFolderId
                      ? folderNameById.get(effectiveFolderId)
                      : null) ?? t.board.ungroupedGroupTitle
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleJumpToExisting(singleDuplicateState.sameFolder!.id)
                }
                className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] text-[var(--tf-text)] border border-[var(--tf-border-control)] hover:border-[var(--tf-accent)] tf-text-sm font-medium transition-colors tf-press"
              >
                <span>{t.duplicates.jumpToExistingBtn}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {!isMulti &&
            !singleDuplicateState.sameFolder &&
            singleDuplicateState.crossFolder.length > 0 && (
              <div
                data-testid="quick-save-cross-folder-dup"
                className="p-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-accent)]/40 bg-[var(--tf-accent-soft)] text-[var(--tf-text)] space-y-2"
              >
                <p className="tf-text-sm font-medium">
                  {t.duplicates.crossFolderWarning(crossFolderNames.join(', '))}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleSaveSingle('copy')}
                    className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] hover:opacity-95 tf-text-sm font-semibold transition-opacity tf-press disabled:opacity-50"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.duplicates.addCopyBtn}</span>
                  </button>
                  {effectiveFolderId && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveSingle('move')}
                      className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] text-[var(--tf-text)] border border-[var(--tf-border-control)] hover:border-[var(--tf-accent)] tf-text-sm font-medium transition-colors tf-press disabled:opacity-50"
                    >
                      <FolderInput className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {t.duplicates.moveFromGroupBtn(firstCrossFolderName)}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}

          {/* Tags with autocomplete */}
          <div className="space-y-1.5">
            <label
              htmlFor="quick-save-tags-input"
              className="flex items-center gap-1.5 tf-text-sm font-medium text-[var(--tf-text-secondary)]"
            >
              <Tag className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.addModal.tagsLabel}</span>
            </label>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-card-meta font-medium"
                  >
                    <span>#{tag}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setTags((prev) => prev.filter((item) => item !== tag))
                      }
                      aria-label={t.editModal.removeTagAria(tag)}
                      className="hover:text-[var(--tf-danger)]"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {canAddMoreTags && (
              <div className="flex items-center gap-1.5">
                <input
                  id="quick-save-tags-input"
                  type="text"
                  value={tagInput}
                  maxLength={MAX_TAG_LENGTH * 2}
                  placeholder={t.addModal.tagsPlaceholder}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleCommitTagInput();
                    }
                  }}
                  className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] tf-text-sm focus:border-[var(--tf-accent)] outline-none"
                />
                <button
                  type="button"
                  onClick={handleCommitTagInput}
                  disabled={!tagInput.trim()}
                  className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] px-2.5 inline-flex items-center justify-center rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] enabled:hover:text-[var(--tf-text)] enabled:hover:border-[var(--tf-border-strong)] disabled:opacity-45 transition-colors tf-press shrink-0"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
            {canAddMoreTags && tagSuggestions.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {tagSuggestions.map((entry) => (
                  <button
                    key={entry.normalized}
                    type="button"
                    onClick={() => {
                      setTags((prev) => appendTagsFromInput(prev, entry.tag));
                      setTagInput('');
                    }}
                    className="px-2 py-0.5 rounded-full border border-[var(--tf-border)] bg-[var(--tf-surface)] hover:border-[var(--tf-accent)] hover:text-[var(--tf-accent-text)] tf-card-meta text-[var(--tf-text-secondary)] transition-colors"
                  >
                    +#{entry.tag}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Pin toggle (single URL) & Auto-close popup option */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {!isMulti && (
              <button
                type="button"
                aria-pressed={pinned}
                onClick={() => setPinned((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-md)] border tf-text-sm font-medium transition-colors tf-press ${
                  pinned
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                }`}
              >
                <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.addModal.pinLabel}</span>
              </button>
            )}

            {isPopupMode && (
              <label className="inline-flex items-center gap-2 tf-text-sm text-[var(--tf-text-secondary)] cursor-pointer min-h-[44px] md:min-h-0">
                <input
                  type="checkbox"
                  checked={autoClosePopup}
                  onChange={(e) => setAutoClosePopup(e.target.checked)}
                  className="w-4 h-4 accent-[var(--tf-accent)] rounded"
                />
                <span>{t.quickSave.autoCloseLabel}</span>
              </label>
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="tf-text-sm text-[var(--tf-danger)] font-medium"
            >
              {error}
            </p>
          )}

          {closingStatus && (
            <p
              role="status"
              className="inline-flex items-center gap-1.5 tf-text-sm text-[var(--tf-accent-text)] font-medium"
            >
              <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{closingStatus}</span>
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={handleClose}
            className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press"
          >
            {t.editModal.cancel}
          </button>
          <button
            ref={saveBtnRef}
            type="button"
            data-testid="quick-save-submit-btn"
            disabled={
              isSaving ||
              Boolean(closingStatus) ||
              (!isMulti && Boolean(singleDuplicateState.sameFolder)) ||
              (isMulti && selectedCount === 0)
            }
            onClick={() => {
              if (isMulti) {
                void handleSaveMulti();
              } else {
                void handleSaveSingle('copy');
              }
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] hover:opacity-95 disabled:opacity-45 tf-text-sm font-semibold transition-opacity tf-press"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>{t.quickSave.savingBtn}</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>
                  {isMulti
                    ? t.quickSave.saveCountBtn(selectedCount)
                    : t.quickSave.saveBtn}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
