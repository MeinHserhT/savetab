'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bookmark,
  Check,
  ClipboardPaste,
  Copy,
  FolderPlus,
  GripVertical,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { ColorSwatchPicker } from '@/components/ColorSwatchPicker';
import { IconSwap } from '@/components/IconSwap';
import { normalizeLinkUrlKey } from '@/lib/kanban-rules';
import { formatShortcutCopy, useIsMacPlatform } from '@/lib/platform';
import {
  createFoldersFromParsedDrop,
  ParsedTabGroupDrop,
  parseTabFlowBackupJson,
  parseTabGroupFromDataTransferAsync,
  parseTabGroupFromTextOrHtml,
  pickNextTabGroupColor,
  readBookmarkFileText,
} from '@/lib/tab-group-drop';
import { TabGroupColor } from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export interface ChromeTabGroupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function buildSaveToTabFlowBookmarklet(origin: string): string {
  const scheme = ['java', 'script:'].join('');
  return `${scheme}(()=>{window.open(${JSON.stringify(
    origin
  )}+'/?add_url='+encodeURIComponent(location.href)+'&add_title='+encodeURIComponent(document.title),'_blank','noopener');})();`;
}

export function ChromeTabGroupModal({
  isOpen,
  onClose,
}: ChromeTabGroupModalProps) {
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  if (!shouldRender) return null;

  return (
    <ChromeTabGroupModalBody
      isOpen={isOpen}
      isClosing={isClosing}
      dataState={dataState}
      handleAnimationEnd={handleAnimationEnd}
      onClose={onClose}
    />
  );
}

interface ChromeTabGroupModalBodyProps {
  isOpen: boolean;
  isClosing: boolean;
  dataState: 'open' | 'closing';
  handleAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void;
  onClose: () => void;
}

function ChromeTabGroupModalBody({
  isOpen,
  isClosing,
  dataState,
  handleAnimationEnd,
  onClose,
}: ChromeTabGroupModalBodyProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const isImportingGroup = useLinkStore((s) => s.isImportingGroup);
  const errorMessage = useLinkStore((s) => s.errorMessage);
  const clearError = useLinkStore((s) => s.clearError);
  const cancelActiveImport = useLinkStore((s) => s.cancelActiveImport);
  const createFolderWithLinks = useLinkStore((s) => s.createFolderWithLinks);
  const importWorkspaceBackup = useLinkStore((s) => s.importWorkspaceBackup);
  const { t } = useLanguageStore();
  const isMac = useIsMacPlatform();

  const [groupName, setGroupName] = useState('');
  const [selectedColor, setSelectedColor] = useState<TabGroupColor>(() =>
    pickNextTabGroupColor(useLinkStore.getState().folders.length)
  );
  const [rawInput, setRawInput] = useState('');
  const [rawHtml, setRawHtml] = useState<string | undefined>(undefined);
  const [isDragOver, setIsDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [bookmarkletCode, setBookmarkletCode] = useState('');
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const groupNameInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bookmarkletAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const justPastedHtmlRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  const importRunIdRef = useRef(0);

  const handleClose = useCallback(() => {
    importRunIdRef.current += 1;
    cancelActiveImport();
    clearError();
    setLocalError(null);
    setShake(false);
    onClose();
  }, [cancelActiveImport, clearError, onClose]);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen) {
      importRunIdRef.current += 1;
      return;
    }
    clearError();
    setLocalError(null);
    setSelectedColor(
      pickNextTabGroupColor(useLinkStore.getState().folders.length)
    );
    const frame = requestAnimationFrame(() => {
      groupNameInputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      importRunIdRef.current += 1;
    };
  }, [isOpen, clearError]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setBookmarkletCode(buildSaveToTabFlowBookmarklet(window.location.origin));
  }, []);

  useEffect(() => {
    const el = bookmarkletAnchorRef.current;
    if (!el) return;
    if (bookmarkletCode) {
      el.setAttribute('href', bookmarkletCode);
    } else {
      el.removeAttribute('href');
    }
  }, [bookmarkletCode]);

  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(copyFeedbackTimerRef.current);
        copyFeedbackTimerRef.current = null;
      }
    };
  }, []);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: handleClose,
  });

  const parsedPayload = useMemo(
    () => parseTabGroupFromTextOrHtml(rawInput, rawHtml),
    [rawInput, rawHtml]
  );

  const detectedBackup = useMemo(
    () => parsedPayload.backup ?? parseTabFlowBackupJson(rawInput),
    [parsedPayload.backup, rawInput]
  );

  const detectedFolderSections = useMemo(
    () =>
      parsedPayload.groups
        ? parsedPayload.groups.filter((g) => g.tabs.length > 0)
        : [],
    [parsedPayload.groups]
  );

  const existingUrlFolderByKey = useMemo(() => {
    const folderNameById = new Map<string, string>();
    for (const folder of folders) {
      folderNameById.set(folder.id, folder.name);
    }
    const byKey = new Map<string, string | null>();
    for (const link of links) {
      const key = normalizeLinkUrlKey(link.url);
      if (!key || byKey.has(key)) continue;
      const folderName = link.folder_id
        ? (folderNameById.get(link.folder_id) ?? null)
        : null;
      byKey.set(key, folderName);
    }
    return byKey;
  }, [links, folders]);

  const duplicateSummary = useMemo(() => {
    if (parsedPayload.tabs.length === 0) return null;
    let duplicateCount = 0;
    let firstMatchedGroupName: string | null | undefined;
    const seenKeys = new Set<string>();

    for (const tab of parsedPayload.tabs) {
      const urlKey = normalizeLinkUrlKey(tab.url);
      if (!urlKey) continue;
      if (existingUrlFolderByKey.has(urlKey)) {
        duplicateCount++;
        if (firstMatchedGroupName === undefined) {
          firstMatchedGroupName = existingUrlFolderByKey.get(urlKey) ?? null;
        }
      } else if (seenKeys.has(urlKey)) {
        duplicateCount++;
      }
      seenKeys.add(urlKey);
    }

    if (duplicateCount === 0) return null;
    return {
      count: duplicateCount,
      matchedExisting: firstMatchedGroupName !== undefined,
      matchedGroupName: firstMatchedGroupName ?? '',
    };
  }, [parsedPayload.tabs, existingUrlFolderByKey]);

  useEffect(() => {
    if (parsedPayload.color) {
      setSelectedColor(parsedPayload.color);
    }
  }, [parsedPayload.color]);

  const isRestoringBackup = Boolean(detectedBackup && !groupName.trim());
  const activeError = localError || errorMessage;
  const duplicateAlertGroupName = duplicateSummary
    ? duplicateSummary.matchedGroupName ||
      (duplicateSummary.matchedExisting
        ? t.sidebar.allSavedTabs
        : groupName.trim() ||
          parsedPayload.groupName ||
          t.board.defaultNewGroupName)
    : '';

  const handleCopyBookmarkletCode = async () => {
    if (!bookmarkletCode) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(bookmarkletCode);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const helper = document.createElement('textarea');
        helper.value = bookmarkletCode;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        helper.style.pointerEvents = 'none';
        document.body.appendChild(helper);
        helper.select();
        copied = document.execCommand('copy');
        document.body.removeChild(helper);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedBookmarklet(true);
      if (copyFeedbackTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
      if (typeof window !== 'undefined') {
        copyFeedbackTimerRef.current = window.setTimeout(() => {
          copyFeedbackTimerRef.current = null;
          setCopiedBookmarklet(false);
        }, 2200);
      }
    }
  };

  const createGroupsFromPayload = (
    payload: ParsedTabGroupDrop,
    customGroupNameTrimmed: string
  ) =>
    createFoldersFromParsedDrop({
      parsed: payload,
      defaultGroupName: t.board.defaultNewGroupName,
      customGroupName: customGroupNameTrimmed,
      fallbackColor: selectedColor,
      getFolderCount: () => useLinkStore.getState().folders.length,
      createFolderWithLinks,
      importWorkspaceBackup,
    });

  const handlePasteFromClipboard = async () => {
    setLocalError(null);
    if (errorMessage) clearError();
    try {
      if (!navigator.clipboard?.readText) {
        throw new Error('Clipboard API unavailable');
      }
      const clipText = await navigator.clipboard.readText();
      if (clipText && clipText.trim()) {
        justPastedHtmlRef.current = false;
        setRawHtml(undefined);
        setRawInput((prev) =>
          prev.trim() ? `${prev.trim()}\n${clipText.trim()}` : clipText.trim()
        );
      } else {
        setLocalError(t.chromeImport.errNoValidUrls);
        textareaRef.current?.focus();
      }
    } catch {
      setLocalError(
        formatShortcutCopy(t.chromeImport.errClipboardBlocked, isMac)
      );
      textareaRef.current?.focus();
    }
  };

  const handleFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    setLocalError(null);
    if (errorMessage) clearError();
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const loaded = await readBookmarkFileText(file);
    if (!loaded) {
      setLocalError(t.chromeImport.errNoValidUrls);
      setShake(true);
      return;
    }
    justPastedHtmlRef.current = false;
    setRawInput(loaded.text);
    setRawHtml(loaded.isHtml ? loaded.text : undefined);
  };

  const runPayloadImport = async (
    payload: ParsedTabGroupDrop,
    customGroupNameTrimmed: string
  ) => {
    if (isImportingGroup) return;
    const prevNoticeId = useLinkStore.getState().workspaceNotice?.id ?? null;
    clearError();
    const runId = ++importRunIdRef.current;
    const isBackupAttempt = Boolean(
      !customGroupNameTrimmed && payload.backup
    );

    const ok = await createGroupsFromPayload(payload, customGroupNameTrimmed);
    if (runId !== importRunIdRef.current || !isOpenRef.current) {
      return;
    }

    if (ok) {
      setGroupName('');
      setRawInput('');
      setRawHtml(undefined);
      handleClose();
      return;
    }

    const storeState = useLinkStore.getState();
    const producedDuplicateSummary =
      storeState.workspaceNotice?.kind === 'bulk-import-summary' &&
      storeState.workspaceNotice.id !== prevNoticeId &&
      !storeState.errorMessage;

    if (producedDuplicateSummary) {
      setGroupName('');
      setRawInput('');
      setRawHtml(undefined);
      handleClose();
      return;
    }

    if (!storeState.errorMessage) {
      setLocalError(
        isBackupAttempt
          ? t.storeErrors.backupImportFailed
          : t.storeErrors.importGroupFailed
      );
    }
    setShake(true);
  };

  const handleDropInBox = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    setLocalError(null);
    if (errorMessage) clearError();

    const dropped = await parseTabGroupFromDataTransferAsync(e.dataTransfer);
    if (dropped.tabs.length === 0 && !dropped.backup) {
      if (dropped.groupName && !groupName.trim()) {
        setGroupName(dropped.groupName);
      }
      setLocalError(
        formatShortcutCopy(t.chromeImport.errChromeFolderBlocked, isMac)
      );
      setShake(true);
      return;
    }

    await runPayloadImport(dropped, groupName.trim());
  };

  const handleSubmitPaste = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (errorMessage) clearError();

    if (parsedPayload.tabs.length === 0 && !detectedBackup) {
      setLocalError(t.chromeImport.errNoValidUrls);
      setShake(true);
      return;
    }

    const payloadToSubmit: ParsedTabGroupDrop =
      detectedBackup && !parsedPayload.backup
        ? { ...parsedPayload, backup: detectedBackup }
        : parsedPayload;

    await runPayloadImport(payloadToSubmit, groupName.trim());
  };

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'chrome-import-modal-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-state={dataState}
      onClick={(e) => {
        if (!isClosing && e.target === e.currentTarget) {
          handleClose();
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-xl rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden flex flex-col max-h-[90dvh] ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="px-5 py-3.5 border-b border-[var(--tf-border)] flex items-center justify-between gap-2 bg-[var(--tf-surface)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FolderPlus
              className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <h2
              id="chrome-import-modal-title"
              className="tf-heading text-[var(--tf-text)] truncate"
            >
              {t.chromeImport.modalTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.chromeImport.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1 min-h-0">
          <form onSubmit={handleSubmitPaste} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 touch:grid-cols-1 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="chrome-import-group-name"
                  className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  {t.chromeImport.groupNameOptionalLabel}
                </label>
                <input
                  ref={groupNameInputRef}
                  id="chrome-import-group-name"
                  type="text"
                  value={groupName}
                  onChange={(e) => {
                    setGroupName(e.target.value);
                    if (errorMessage) clearError();
                  }}
                  placeholder={
                    parsedPayload.groupName ||
                    t.chromeImport.groupNameOptionalPlaceholder
                  }
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 tf-text-body rounded-[var(--tf-radius-md)] bg-[var(--tf-card)] border border-[var(--tf-border-control)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150"
                />
              </div>

              <div className="space-y-1.5">
                <span
                  id="chrome-import-color-label"
                  className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  {t.chromeImport.colorLabel}
                </span>
                <ColorSwatchPicker
                  selectedColor={selectedColor}
                  onSelect={setSelectedColor}
                  getColorLabel={(cKey) => t.board.colors[cKey]}
                  groupAriaLabel={t.chromeImport.colorLabel}
                  ringOffsetClass="ring-offset-[var(--tf-elevated)]"
                  className="max-w-[280px] md:max-w-[200px] touch:max-w-[280px]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="chrome-import-urls"
                  className="tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  {t.chromeImport.pasteInputLabel}
                </label>
                <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".html,.htm,.json,.txt,.md"
                    onChange={handleFileInputChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    data-testid="upload-bookmarks-file-btn"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-md)] tf-text-sm font-medium bg-[var(--tf-card)] border border-[var(--tf-border-control)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.chromeImport.uploadBookmarkFileBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePasteFromClipboard}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-md)] tf-text-sm font-medium bg-[var(--tf-card)] border border-[var(--tf-border-control)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press whitespace-nowrap shrink-0"
                  >
                    <ClipboardPaste
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t.chromeImport.pasteFromClipboardBtn}</span>
                  </button>
                </div>
              </div>

              <textarea
                ref={textareaRef}
                id="chrome-import-urls"
                rows={6}
                value={rawInput}
                onChange={(e) => {
                  setRawInput(e.target.value);
                  if (justPastedHtmlRef.current) {
                    justPastedHtmlRef.current = false;
                  } else {
                    setRawHtml(undefined);
                  }
                  setLocalError(null);
                  if (errorMessage) clearError();
                }}
                onPaste={(e) => {
                  const htmlData = e.clipboardData.getData('text/html');
                  if (htmlData) {
                    justPastedHtmlRef.current = true;
                    setRawHtml(htmlData);
                  } else {
                    justPastedHtmlRef.current = false;
                    setRawHtml(undefined);
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isDragOver) setIsDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setIsDragOver(false);
                  }
                }}
                onDrop={handleDropInBox}
                onAnimationEnd={(e) => {
                  if (e.animationName === 'tf-shake') setShake(false);
                }}
                placeholder={t.chromeImport.pasteInputPlaceholder}
                className={`block w-full p-3 tf-text-body rounded-[var(--tf-radius-md)] border transition-colors duration-150 text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] resize-y ${
                  isDragOver
                    ? 'border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-card)]'
                } ${shake ? 'tf-shake' : ''}`}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 tf-text-sm text-[var(--tf-text-muted)]">
                <span>{t.chromeImport.pasteDropHint}</span>
                {isRestoringBackup && detectedBackup ? (
                  <span
                    data-testid="chrome-import-backup-summary"
                    className="tf-tabular text-[var(--tf-accent-text)] font-medium"
                  >
                    {t.chromeImport.detectedBackupSummary(
                      detectedBackup.folders.length,
                      detectedBackup.links.length
                    )}
                  </span>
                ) : parsedPayload.tabs.length > 0 ? (
                  <span className="tf-tabular text-[var(--tf-accent-text)] font-medium">
                    {t.chromeImport.detectedTabsCount(
                      parsedPayload.tabs.length
                    )}
                    {detectedFolderSections.length > 1
                      ? ` · ${t.chromeImport.detectedFoldersCount(
                          detectedFolderSections.length
                        )}`
                      : parsedPayload.groupName
                      ? ` · ${t.chromeImport.detectedGroupName(
                          parsedPayload.groupName
                        )}`
                      : ''}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="pt-3.5 border-t border-[var(--tf-border)] space-y-1">
              <div className="tf-text-sm font-semibold text-[var(--tf-text)] flex items-center gap-1.5">
                <Bookmark
                  className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                  aria-hidden="true"
                />
                <span>{t.chromeImport.extBookmarkTipTitle}</span>
              </div>
              <p className="tf-text-body text-[var(--tf-text-secondary)] max-w-[65ch]">
                {formatShortcutCopy(t.chromeImport.extBookmarkTipDesc, isMac)}
              </p>
            </div>

            <section
              aria-labelledby="chrome-import-bookmarklet-title"
              data-testid="bookmarklet-section"
              className="p-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] space-y-2.5"
            >
              <div className="space-y-1">
                <h3
                  id="chrome-import-bookmarklet-title"
                  className="tf-text-sm font-semibold text-[var(--tf-text)] flex items-center gap-1.5"
                >
                  <Bookmark
                    className="w-4 h-4 text-[var(--tf-accent-text)] shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.bookmarklet.bookmarkletTitle}</span>
                </h3>
                <p className="tf-text-sm text-[var(--tf-text-secondary)] max-w-[65ch]">
                  {t.bookmarklet.bookmarkletDesc}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  ref={bookmarkletAnchorRef}
                  draggable
                  data-testid="tabflow-bookmarklet-link"
                  onClick={(e) => e.preventDefault()}
                  title={t.bookmarklet.bookmarkletDesc}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] border border-[color-mix(in_srgb,var(--tf-accent)_45%,var(--tf-border-control))] bg-[var(--tf-accent-soft)] hover:bg-[var(--tf-accent-soft-hover)] hover:border-[var(--tf-accent)] tf-text-sm font-semibold text-[var(--tf-text)] cursor-grab active:cursor-grabbing select-none transition-colors duration-150 whitespace-nowrap"
                >
                  <GripVertical
                    className="w-3.5 h-3.5 text-[var(--tf-accent-text)] shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.bookmarklet.bookmarkletDragLabel}</span>
                </a>
                <button
                  type="button"
                  data-testid="copy-bookmarklet-code-btn"
                  disabled={!bookmarkletCode}
                  onClick={() => void handleCopyBookmarkletCode()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] disabled:opacity-50 transition-colors duration-150 tf-press whitespace-nowrap"
                >
                  {copiedBookmarklet ? (
                    <Check
                      className="w-3.5 h-3.5 text-[var(--tf-accent-text)] shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {copiedBookmarklet
                      ? t.bookmarklet.bookmarkletCopied
                      : t.bookmarklet.bookmarkletCopyCode}
                  </span>
                </button>
              </div>
            </section>

            {duplicateSummary && (
              <div
                role="alert"
                data-testid="chrome-import-duplicate-alert"
                className="px-3.5 py-2.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-surface)] border-l-2 border-l-[var(--tf-accent)] flex items-start gap-2.5 tf-text-sm text-[var(--tf-text)]"
              >
                <AlertTriangle
                  className="w-4 h-4 shrink-0 mt-0.5 text-[var(--tf-accent)]"
                  aria-hidden="true"
                />
                <span className="font-medium">
                  {t.chromeImport.duplicateBatchAlert(
                    duplicateSummary.count,
                    duplicateAlertGroupName
                  )}
                </span>
              </div>
            )}

            {activeError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] tf-text-sm text-[var(--tf-danger)] flex items-start gap-2"
              >
                <AlertCircle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{activeError}</span>
              </div>
            )}

            <div className="pt-2 border-t border-[var(--tf-border)] flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
              >
                {t.sidebar.cancel}
              </button>
              <button
                type="submit"
                disabled={isImportingGroup}
                aria-busy={isImportingGroup}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 disabled:opacity-50 transition-opacity duration-150 tf-press whitespace-nowrap shrink-0"
              >
                <IconSwap
                  active={isImportingGroup}
                  idle={<FolderPlus className="w-4 h-4" />}
                  busy={
                    <Loader2
                      className={`w-4 h-4${
                        isImportingGroup ? ' animate-spin' : ''
                      }`}
                    />
                  }
                />
                <span>
                  {isImportingGroup
                    ? t.chromeImport.creatingBtn
                    : isRestoringBackup
                    ? t.chromeImport.restoreBackupSubmit
                    : t.chromeImport.createGroupSubmit(
                        parsedPayload.tabs.length
                      )}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}


