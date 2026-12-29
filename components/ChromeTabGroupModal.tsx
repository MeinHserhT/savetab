'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  FolderInput,
  FolderPlus,
  Globe,
  GripVertical,
  Link2,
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
  buildHierarchicalFolderOptions,
  copyTextToClipboard,
  pickNextTabGroupColor,
  scrollToBoardColumn,
} from '@/lib/tab-ui-helpers';
import {
  createFoldersFromParsedDrop,
  MAX_DROP_FILE_BYTES,
  ParsedTabGroupDrop,
  ParsedTabGroupSection,
  ParsedTabItem,
  parseTabGroupFromDataTransferAsync,
  parseTabGroupFromTextOrHtml,
  readBookmarkFileText,
  readClipboardTextAndHtml,
} from '@/lib/tab-group-drop';
import { Folder, LinkStatus, TabGroupColor } from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export interface ImportModalPrefill {
  initialText?: string;
  initialHtml?: string;
  defaultFolderId?: string | null;
}

export interface ChromeTabGroupModalProps {
  isOpen: boolean;
  initialText?: string;
  initialHtml?: string;
  defaultFolderId?: string | null;
  onClose: () => void;
}

function buildSaveToTabFlowBookmarklet(origin: string): string {
  const scheme = ['java', 'script:'].join('');
  return `${scheme}(()=>{window.open(${JSON.stringify(
    origin
  )}+'/?add_url='+encodeURIComponent(location.href)+'&add_title='+encodeURIComponent(document.title)+'&popup=1','tabflow_quicksave','width=460,height=540,resizable=yes,scrollbars=yes,noopener');})();`;
}

function formatDisplayUrlParts(rawUrl: string): {
  host: string;
  pathAndQuery: string;
} {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const rest = `${path}${parsed.search}${parsed.hash}`;
    return { host, pathAndQuery: rest };
  } catch {
    return { host: rawUrl, pathAndQuery: '' };
  }
}

export function ChromeTabGroupModal({
  isOpen,
  initialText,
  initialHtml,
  defaultFolderId,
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
      initialText={initialText}
      initialHtml={initialHtml}
      defaultFolderId={defaultFolderId}
      onClose={onClose}
    />
  );
}

interface ChromeTabGroupModalBodyProps {
  isOpen: boolean;
  isClosing: boolean;
  dataState: 'open' | 'closing';
  handleAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void;
  initialText?: string;
  initialHtml?: string;
  defaultFolderId?: string | null;
  onClose: () => void;
}

interface ReviewLinkItem {
  tab: ParsedTabItem;
  urlKey: string;
  host: string;
  pathAndQuery: string;
  isExisting: boolean;
  existingGroupName: string;
  checked: boolean;
}

function ChromeTabGroupModalBody({
  isOpen,
  isClosing,
  dataState,
  handleAnimationEnd,
  initialText,
  initialHtml,
  defaultFolderId,
  onClose,
}: ChromeTabGroupModalBodyProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const isImportingGroup = useLinkStore((s) => s.isImportingGroup);
  const errorMessage = useLinkStore((s) => s.errorMessage);
  const clearError = useLinkStore((s) => s.clearError);
  const cancelActiveImport = useLinkStore((s) => s.cancelActiveImport);
  const createFolderWithLinks = useLinkStore((s) => s.createFolderWithLinks);
  const addLinksBatchToFolder = useLinkStore((s) => s.addLinksBatchToFolder);
  const updateFolder = useLinkStore((s) => s.updateFolder);
  const importWorkspaceBackup = useLinkStore((s) => s.importWorkspaceBackup);
  const t = useLanguageStore((s) => s.t);
  const isMac = useIsMacPlatform();

  const resolveInitialFolderId = useCallback(
    (
      requestedFolderId: string | null | undefined,
      currentFolders: Folder[],
      currentActiveFolderId: string | null
    ): string | null => {
      if (
        requestedFolderId &&
        requestedFolderId !== '__ungrouped__' &&
        currentFolders.some((f) => f.id === requestedFolderId)
      ) {
        return requestedFolderId;
      }
      if (
        currentActiveFolderId &&
        currentActiveFolderId !== '__ungrouped__' &&
        currentFolders.some((f) => f.id === currentActiveFolderId)
      ) {
        return currentActiveFolderId;
      }
      return null;
    },
    []
  );

  const initialTargetFolder = resolveInitialFolderId(
    defaultFolderId,
    folders,
    activeFolderId
  );

  const [destinationMode, setDestinationMode] = useState<'existing' | 'new'>(
    () => (initialTargetFolder ? 'existing' : 'new')
  );
  const [selectedFolderId, setSelectedFolderId] = useState<string>(
    () => initialTargetFolder ?? folders[0]?.id ?? ''
  );
  const [groupName, setGroupName] = useState('');
  const [selectedColor, setSelectedColor] = useState<TabGroupColor>(() =>
    pickNextTabGroupColor(useLinkStore.getState().folders.length)
  );
  const [rawInput, setRawInput] = useState(() => initialText ?? '');
  const [rawHtml, setRawHtml] = useState<string | undefined>(() => initialHtml);
  const [cleanUrls, setCleanUrls] = useState(true);
  const [excludedKeys, setExcludedKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [includedCrossFolderKeys, setIncludedCrossFolderKeys] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [isAddingToExisting, setIsAddingToExisting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [bookmarkletCode, setBookmarkletCode] = useState('');
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const groupNameInputRef = useRef<HTMLInputElement | null>(null);
  const folderSelectRef = useRef<HTMLSelectElement | null>(null);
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
    setIsAddingToExisting(false);
    onClose();
  }, [cancelActiveImport, clearError, onClose]);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen) {
      importRunIdRef.current += 1;
      return;
    }
    const storeState = useLinkStore.getState();
    const resolvedFolder = resolveInitialFolderId(
      defaultFolderId,
      storeState.folders,
      storeState.activeFolderId
    );
    clearError();
    setLocalError(null);
    setShake(false);
    setIsAddingToExisting(false);
    setCleanUrls(true);
    setExcludedKeys(new Set());
    setIncludedCrossFolderKeys(new Set());
    setGroupName('');
    setRawInput(initialText ?? '');
    setRawHtml(initialHtml);
    setDestinationMode(resolvedFolder ? 'existing' : 'new');
    setSelectedFolderId(resolvedFolder ?? storeState.folders[0]?.id ?? '');
    setSelectedColor(pickNextTabGroupColor(storeState.folders.length));

    const frame = requestAnimationFrame(() => {
      if (initialText || initialHtml) {
        if (resolvedFolder) {
          folderSelectRef.current?.focus();
        } else {
          groupNameInputRef.current?.focus();
        }
      } else {
        textareaRef.current?.focus();
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      importRunIdRef.current += 1;
    };
  }, [
    isOpen,
    initialText,
    initialHtml,
    defaultFolderId,
    clearError,
    resolveInitialFolderId,
  ]);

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
      isOpenRef.current = false;
      if (
        copyFeedbackTimerRef.current !== null &&
        typeof window !== 'undefined'
      ) {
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
    () =>
      parseTabGroupFromTextOrHtml(
        rawInput,
        rawHtml,
        undefined,
        undefined,
        undefined,
        undefined,
        { cleanUrls }
      ),
    [rawInput, rawHtml, cleanUrls]
  );

  const detectedBackup = parsedPayload.backup ?? null;

  const detectedFolderSections = useMemo(
    () =>
      parsedPayload.groups
        ? parsedPayload.groups.filter((g) => g.tabs.length > 0)
        : [],
    [parsedPayload.groups]
  );

  const linkCountsByFolderId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of links) {
      if (!link.folder_id) continue;
      counts.set(link.folder_id, (counts.get(link.folder_id) ?? 0) + 1);
    }
    return counts;
  }, [links]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folders) {
      map.set(folder.id, folder.name);
    }
    return map;
  }, [folders]);

  const folderOptions = useMemo(
    () =>
      buildHierarchicalFolderOptions(folders, 'path').map((opt) => ({
        id: opt.id,
        label: opt.label,
        name: folderNameById.get(opt.id) ?? opt.label,
        count: linkCountsByFolderId.get(opt.id) ?? 0,
      })),
    [folders, folderNameById, linkCountsByFolderId]
  );

  const canChooseExistingGroup =
    folderOptions.length > 0 &&
    !detectedBackup &&
    detectedFolderSections.length <= 1;

  const effectiveDestinationMode: 'existing' | 'new' =
    canChooseExistingGroup && destinationMode === 'existing'
      ? 'existing'
      : 'new';

  const effectiveSelectedFolderId = useMemo(() => {
    if (
      selectedFolderId &&
      folderOptions.some((f) => f.id === selectedFolderId)
    ) {
      return selectedFolderId;
    }
    return folderOptions[0]?.id ?? '';
  }, [selectedFolderId, folderOptions]);

  const selectedFolderObj = useMemo(
    () =>
      folderOptions.find((f) => f.id === effectiveSelectedFolderId) ?? null,
    [folderOptions, effectiveSelectedFolderId]
  );

  const existingLocationsByKey = useMemo(() => {
    const byKey = new Map<
      string,
      Array<{ folderId: string | null; folderName: string | null }>
    >();
    for (const link of links) {
      const key = normalizeLinkUrlKey(link.url);
      if (!key) continue;
      const list = byKey.get(key) ?? [];
      list.push({
        folderId: link.folder_id,
        folderName: link.folder_id
          ? (folderNameById.get(link.folder_id) ?? null)
          : null,
      });
      byKey.set(key, list);
    }
    return byKey;
  }, [links, folderNameById]);

  const reviewItems: Array<ReviewLinkItem & { isSameFolderBlocked: boolean }> =
    useMemo(() => {
      const targetFolderId =
        effectiveDestinationMode === 'existing'
          ? effectiveSelectedFolderId || null
          : null;
      return parsedPayload.tabs.map((tab) => {
        const urlKey =
          normalizeLinkUrlKey(tab.url) || tab.url.trim().toLowerCase();
        const locs = urlKey ? existingLocationsByKey.get(urlKey) ?? [] : [];
        const isExisting = locs.length > 0;
        const isSameFolderBlocked = Boolean(
          targetFolderId && locs.some((loc) => loc.folderId === targetFolderId)
        );
        const preferredLoc =
          (targetFolderId &&
            locs.find((loc) => loc.folderId === targetFolderId)) ||
          locs[0] ||
          null;
        const existingGroupName = isExisting
          ? preferredLoc?.folderName || t.sidebar.allSavedTabs
          : '';
        const { host, pathAndQuery } = formatDisplayUrlParts(tab.url);
        const checked = isSameFolderBlocked
          ? false
          : isExisting
          ? includedCrossFolderKeys.has(urlKey)
          : !excludedKeys.has(urlKey);
        return {
          tab,
          urlKey,
          host,
          pathAndQuery,
          isExisting,
          isSameFolderBlocked,
          existingGroupName,
          checked,
        };
      });
    }, [
      parsedPayload.tabs,
      existingLocationsByKey,
      effectiveDestinationMode,
      effectiveSelectedFolderId,
      excludedKeys,
      includedCrossFolderKeys,
      t.sidebar.allSavedTabs,
    ]);

  const selectableItems = useMemo(
    () => reviewItems.filter((item) => !item.isSameFolderBlocked),
    [reviewItems]
  );

  const selectedItems = useMemo(
    () => selectableItems.filter((item) => item.checked),
    [selectableItems]
  );

  const cleanedCount = useMemo(
    () => reviewItems.filter((item) => item.tab.wasCleaned).length,
    [reviewItems]
  );

  const existingDuplicateCount = useMemo(
    () => reviewItems.filter((item) => item.isExisting).length,
    [reviewItems]
  );
  const inTextDuplicateCount = parsedPayload.duplicateInInputCount ?? 0;
  const skippedTruncatedCount = parsedPayload.skippedTruncatedCount ?? 0;
  const allSelectableChecked =
    selectableItems.length > 0 &&
    selectedItems.length === selectableItems.length;

  useEffect(() => {
    if (parsedPayload.color) {
      setSelectedColor(parsedPayload.color);
    }
  }, [parsedPayload.color]);

  const isRestoringBackup = Boolean(
    detectedBackup && effectiveDestinationMode === 'new' && !groupName.trim()
  );
  const isBusy = isImportingGroup || isAddingToExisting;
  const activeError = localError || errorMessage;
  const hasReviewableLinks = reviewItems.length > 0 && !isRestoringBackup;

  const toggleItemSelection = (urlKey: string) => {
    const item = reviewItems.find((r) => r.urlKey === urlKey);
    if (!item || item.isSameFolderBlocked) return;
    if (item.isExisting) {
      setIncludedCrossFolderKeys((prev) => {
        const next = new Set(prev);
        if (next.has(urlKey)) next.delete(urlKey);
        else next.add(urlKey);
        return next;
      });
    } else {
      setExcludedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(urlKey)) {
          next.delete(urlKey);
        } else {
          next.add(urlKey);
        }
        return next;
      });
    }
    if (localError) setLocalError(null);
  };

  const handleToggleSelectAll = () => {
    if (allSelectableChecked) {
      setExcludedKeys(
        new Set(
          selectableItems.filter((i) => !i.isExisting).map((item) => item.urlKey)
        )
      );
      setIncludedCrossFolderKeys(new Set());
    } else {
      setExcludedKeys(new Set());
      setIncludedCrossFolderKeys(
        new Set(
          selectableItems.filter((i) => i.isExisting).map((item) => item.urlKey)
        )
      );
    }
    if (localError) setLocalError(null);
  };

  const handleCopyBookmarkletCode = async () => {
    if (!bookmarkletCode) return;
    const copied = await copyTextToClipboard(bookmarkletCode);
    if (!copied || !isOpenRef.current) return;
    setCopiedBookmarklet(true);
    if (
      copyFeedbackTimerRef.current !== null &&
      typeof window !== 'undefined'
    ) {
      window.clearTimeout(copyFeedbackTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      copyFeedbackTimerRef.current = window.setTimeout(() => {
        copyFeedbackTimerRef.current = null;
        setCopiedBookmarklet(false);
      }, 2200);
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
      preserveRawUrl: !cleanUrls,
      getFolderCount: () => useLinkStore.getState().folders.length,
      createFolderWithLinks,
      importWorkspaceBackup,
    });

  const handlePasteFromClipboard = async () => {
    if (isBusy) return;
    setLocalError(null);
    if (errorMessage) clearError();
    const opId = ++importRunIdRef.current;
    try {
      const clip = await readClipboardTextAndHtml();
      if (opId !== importRunIdRef.current || !isOpenRef.current) return;
      if (clip && (clip.text.trim() || clip.html?.trim())) {
        justPastedHtmlRef.current = false;
        setExcludedKeys(new Set());
        setIncludedCrossFolderKeys(new Set());
        setRawHtml((prev) =>
          clip.html
            ? prev
              ? `${prev}\n${clip.html}`
              : clip.html
            : prev
        );
        setRawInput((prev) =>
          prev.trim() ? `${prev.trim()}\n${clip.text.trim()}` : clip.text.trim()
        );
      } else {
        setLocalError(t.chromeImport.errNoValidUrls);
        textareaRef.current?.focus();
      }
    } catch {
      if (opId !== importRunIdRef.current || !isOpenRef.current) return;
      setLocalError(
        formatShortcutCopy(t.chromeImport.errClipboardBlocked, isMac)
      );
      textareaRef.current?.focus();
    }
  };

  const handleFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (isBusy || !file) return;
    setLocalError(null);
    if (errorMessage) clearError();
    if (file.size > MAX_DROP_FILE_BYTES) {
      const maxMb = Math.round(MAX_DROP_FILE_BYTES / (1024 * 1024));
      setLocalError(`${t.storeErrors.importGroupFailed} (≤ ${maxMb} MB)`);
      setShake(true);
      return;
    }
    const opId = ++importRunIdRef.current;
    const loaded = await readBookmarkFileText(file);
    if (opId !== importRunIdRef.current || !isOpenRef.current) return;
    if (!loaded) {
      setLocalError(t.chromeImport.errNoValidUrls);
      setShake(true);
      return;
    }
    justPastedHtmlRef.current = false;
    setExcludedKeys(new Set());
    setIncludedCrossFolderKeys(new Set());
    setRawInput(loaded.text);
    setRawHtml(loaded.isHtml ? loaded.text : undefined);
  };

  const runPayloadImport = async (
    payload: ParsedTabGroupDrop,
    customGroupNameTrimmed: string
  ) => {
    if (isBusy) return;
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
      setExcludedKeys(new Set());
      setIncludedCrossFolderKeys(new Set());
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
      setExcludedKeys(new Set());
      setIncludedCrossFolderKeys(new Set());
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
    if (isBusy) return;
    setLocalError(null);
    if (errorMessage) clearError();

    const droppedFiles = Array.from(e.dataTransfer.files ?? []);
    const hasOversizeFile = droppedFiles.some(
      (file) => file.size > MAX_DROP_FILE_BYTES
    );

    const opId = ++importRunIdRef.current;
    const dropped = await parseTabGroupFromDataTransferAsync(e.dataTransfer);
    if (opId !== importRunIdRef.current || !isOpenRef.current) return;

    if (dropped.tabs.length === 0 && !dropped.backup) {
      if (hasOversizeFile) {
        const maxMb = Math.round(MAX_DROP_FILE_BYTES / (1024 * 1024));
        setLocalError(`${t.storeErrors.importGroupFailed} (≤ ${maxMb} MB)`);
        setShake(true);
        return;
      }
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
    if (isBusy) return;
    setLocalError(null);
    if (errorMessage) clearError();

    if (parsedPayload.tabs.length === 0 && !detectedBackup) {
      setLocalError(t.chromeImport.errNoValidUrls);
      setShake(true);
      return;
    }

    if (isRestoringBackup && detectedBackup) {
      await runPayloadImport(parsedPayload, '');
      return;
    }

    if (selectedItems.length === 0) {
      setLocalError(t.chromeImport.errNoLinksSelected);
      setShake(true);
      return;
    }

    if (
      effectiveDestinationMode === 'existing' &&
      effectiveSelectedFolderId
    ) {
      const targetFolder = useLinkStore
        .getState()
        .folders.find((f) => f.id === effectiveSelectedFolderId);
      if (!targetFolder) {
        setLocalError(t.storeErrors.importGroupFailed);
        setShake(true);
        return;
      }

      const runId = ++importRunIdRef.current;
      setIsAddingToExisting(true);
      try {
        const result = await addLinksBatchToFolder(
          targetFolder.id,
          selectedItems.map((item) => ({
            url: item.tab.url,
            ...(item.tab.title ? { title: item.tab.title } : {}),
            tags: item.tab.tags ?? [],
            status: LinkStatus.UNREAD,
          })),
          {
            preserveRawUrl: !cleanUrls,
            notifyOnAdd: true,
          }
        );

        if (runId !== importRunIdRef.current || !isOpenRef.current) {
          return;
        }

        if (result.added.length > 0 || result.skippedDuplicates > 0) {
          if (result.added.length > 0) {
            if (targetFolder.collapsed) {
              void updateFolder(targetFolder.id, { collapsed: false });
            }
            requestAnimationFrame(() => {
              scrollToBoardColumn(targetFolder.id);
            });
          }
          setGroupName('');
          setRawInput('');
          setRawHtml(undefined);
          setExcludedKeys(new Set());
          setIncludedCrossFolderKeys(new Set());
          handleClose();
          return;
        }

        if (!useLinkStore.getState().errorMessage) {
          setLocalError(t.storeErrors.importGroupFailed);
        }
        setShake(true);
      } finally {
        if (runId === importRunIdRef.current) {
          setIsAddingToExisting(false);
        }
      }
      return;
    }

    const selectedKeySet = new Set(selectedItems.map((item) => item.urlKey));
    const filteredTabs = selectedItems.map((item) => item.tab);
    let filteredGroups: ParsedTabGroupSection[] | undefined;
    if (parsedPayload.groups && parsedPayload.groups.length > 0) {
      const mapped = parsedPayload.groups.map((sec) => ({
        ...sec,
        tabs: sec.tabs.filter((tab) => {
          const key =
            normalizeLinkUrlKey(tab.url) || tab.url.trim().toLowerCase();
          return selectedKeySet.has(key);
        }),
      }));
      const byTempId = new Map<string, ParsedTabGroupSection>();
      for (const sec of mapped) {
        if (sec.tempId) byTempId.set(sec.tempId, sec);
      }
      // Retain empty intermediate parent folders that have kept descendants so 2–3 level
      // bookmark trees are never flattened during selective import.
      const keptAncestorTempIds = new Set<string>();
      for (const sec of mapped) {
        if (sec.tabs.length === 0) continue;
        let cursor = sec.parentTempId ?? null;
        const visited = new Set<string>();
        while (cursor && !visited.has(cursor)) {
          visited.add(cursor);
          keptAncestorTempIds.add(cursor);
          cursor = byTempId.get(cursor)?.parentTempId ?? null;
        }
      }
      filteredGroups = mapped.filter(
        (sec) =>
          sec.tabs.length > 0 ||
          (Boolean(sec.tempId) && keptAncestorTempIds.has(sec.tempId!))
      );
    }

    const payloadToSubmit: ParsedTabGroupDrop = {
      ...parsedPayload,
      backup: undefined,
      tabs: filteredTabs,
      groups:
        filteredGroups && filteredGroups.length > 0
          ? filteredGroups
          : [{ groupName: parsedPayload.groupName, tabs: filteredTabs }],
    };

    await runPayloadImport(payloadToSubmit, groupName.trim());
  };

  const submitLabel = isBusy
    ? effectiveDestinationMode === 'existing'
      ? t.chromeImport.addingBtn
      : t.chromeImport.creatingBtn
    : isRestoringBackup
    ? t.chromeImport.restoreBackupSubmit
    : effectiveDestinationMode === 'existing' && selectedFolderObj
    ? t.chromeImport.addToGroupSubmit(
        selectedItems.length,
        selectedFolderObj.name
      )
    : t.chromeImport.createGroupSubmit(selectedItems.length);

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
        className={`w-full max-w-2xl rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden flex flex-col max-h-[90dvh] ${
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

        <form
          onSubmit={handleSubmitPaste}
          className="flex flex-col flex-1 min-h-0"
        >
          <div className="p-5 overflow-y-auto space-y-4 flex-1 min-h-0">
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
                    disabled={isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-md)] tf-text-sm font-medium bg-[var(--tf-card)] border border-[var(--tf-border-control)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.chromeImport.uploadBookmarkFileBtn}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handlePasteFromClipboard}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-md)] tf-text-sm font-medium bg-[var(--tf-card)] border border-[var(--tf-border-control)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press disabled:opacity-50 whitespace-nowrap shrink-0"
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
                rows={hasReviewableLinks ? 3 : 5}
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

              {!isRestoringBackup && (
                <label className="flex items-center gap-2.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] pt-0.5 cursor-pointer select-none tf-text-sm text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] transition-colors duration-150">
                  <input
                    type="checkbox"
                    data-testid="chrome-import-clean-urls-toggle"
                    checked={cleanUrls}
                    onChange={(e) => setCleanUrls(e.target.checked)}
                    className="w-4 h-4 rounded accent-[var(--tf-accent)] shrink-0 cursor-pointer"
                  />
                  <Link2
                    className="w-3.5 h-3.5 text-[var(--tf-accent-text)] shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.chromeImport.cleanUrlsToggleLabel}</span>
                </label>
              )}
            </div>

            {hasReviewableLinks && (
              <section
                aria-labelledby="chrome-import-review-heading"
                data-testid="chrome-import-review-list"
                className="space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <h3
                      id="chrome-import-review-heading"
                      className="tf-text-sm font-semibold text-[var(--tf-text)]"
                    >
                      {t.chromeImport.reviewListLabel}
                    </h3>
                    {cleanedCount > 0 && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full tf-text-sm font-medium bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-tabular">
                        {t.chromeImport.cleanedSummaryPill(cleanedCount)}
                      </span>
                    )}
                    {inTextDuplicateCount > 0 && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full tf-text-sm font-medium bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-text-secondary)] tf-tabular">
                        {t.chromeImport.inTextDuplicatesPill(
                          inTextDuplicateCount
                        )}
                      </span>
                    )}
                    {skippedTruncatedCount > 0 && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full tf-text-sm font-medium bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-text-muted)] tf-tabular">
                        {t.chromeImport.truncatedSkippedPill(
                          skippedTruncatedCount
                        )}
                      </span>
                    )}
                  </div>

                  {selectableItems.length > 0 && (
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="tf-text-sm tf-tabular text-[var(--tf-text-muted)]">
                        {t.chromeImport.selectedCountLabel(
                          selectedItems.length,
                          selectableItems.length
                        )}
                      </span>
                      <button
                        type="button"
                        data-testid="chrome-import-toggle-all-btn"
                        onClick={handleToggleSelectAll}
                        className="min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press"
                      >
                        {allSelectableChecked
                          ? t.chromeImport.deselectAllBtn
                          : t.chromeImport.selectAllBtn}
                      </button>
                    </div>
                  )}
                </div>

                <div className="max-h-56 overflow-y-auto rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] divide-y divide-[var(--tf-border)]">
                  {reviewItems.map((item) => {
                    const unwrappedHost = item.tab.unwrappedFrom?.[0];
                    const removedParams = item.tab.removedParams ?? [];
                    return (
                      <label
                        key={item.urlKey}
                        data-testid="chrome-import-review-row"
                        className={`flex items-start sm:items-center gap-2.5 px-3 py-2 min-h-[44px] md:min-h-[38px] touch:min-h-[44px] transition-colors duration-150 ${
                          item.isSameFolderBlocked
                            ? 'opacity-65 bg-[var(--tf-surface)]/60 cursor-not-allowed'
                            : 'hover:bg-[var(--tf-card-hover)] cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={item.checked}
                          disabled={item.isSameFolderBlocked}
                          onChange={() => toggleItemSelection(item.urlKey)}
                          className="w-4 h-4 mt-0.5 sm:mt-0 rounded accent-[var(--tf-accent)] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                        />
                        <Globe
                          className="w-3.5 h-3.5 mt-0.5 sm:mt-0 text-[var(--tf-text-muted)] shrink-0"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                          <span
                            title={item.tab.url}
                            className="min-w-0 flex-1 truncate tf-text-sm"
                          >
                            {item.tab.title ? (
                              <>
                                <span className="font-medium text-[var(--tf-text)]">
                                  {item.tab.title}
                                </span>
                                <span className="text-[var(--tf-text-muted)]">
                                  {' · '}
                                  {item.host}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="font-medium text-[var(--tf-text)]">
                                  {item.host}
                                </span>
                                {item.pathAndQuery && (
                                  <span className="text-[var(--tf-text-secondary)]">
                                    {item.pathAndQuery}
                                  </span>
                                )}
                              </>
                            )}
                          </span>

                          <div className="flex flex-wrap items-center gap-1 shrink-0">
                            {item.isExisting ? (
                              <span
                                data-testid="chrome-import-existing-badge"
                                className="inline-flex items-center px-2 py-0.5 rounded-full tf-text-sm font-medium bg-[var(--tf-elevated)] border border-[var(--tf-border)] text-[var(--tf-text-secondary)] max-w-[14rem] truncate"
                              >
                                {t.chromeImport.alreadySavedInBadge(
                                  item.existingGroupName
                                )}
                              </span>
                            ) : (
                              <>
                                {unwrappedHost && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded tf-text-sm font-medium bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] whitespace-nowrap">
                                    {t.chromeImport.unwrappedBadge(
                                      unwrappedHost
                                    )}
                                  </span>
                                )}
                                {removedParams.length > 0 && (
                                  <span
                                    title={removedParams.join(', ')}
                                    className="inline-flex items-center px-1.5 py-0.5 rounded tf-text-sm font-medium bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-text-muted)] whitespace-nowrap"
                                  >
                                    {t.chromeImport.strippedParamsBadge(
                                      removedParams
                                    )}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </section>
            )}

            {!isRestoringBackup && (
              <div className="space-y-3 pt-2 border-t border-[var(--tf-border)]">
                {canChooseExistingGroup && (
                  <div className="space-y-1.5">
                    <span
                      id="chrome-import-destination-label"
                      className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                    >
                      {t.chromeImport.destinationLabel}
                    </span>
                    <div
                      role="group"
                      aria-labelledby="chrome-import-destination-label"
                      className="grid grid-cols-2 gap-1.5 p-1 rounded-[var(--tf-radius-md)] bg-[var(--tf-surface)] border border-[var(--tf-border)]"
                    >
                      <button
                        type="button"
                        data-testid="chrome-import-dest-existing"
                        aria-pressed={effectiveDestinationMode === 'existing'}
                        onClick={() => setDestinationMode('existing')}
                        className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm font-medium transition-colors duration-150 tf-press ${
                          effectiveDestinationMode === 'existing'
                            ? 'bg-[var(--tf-card)] text-[var(--tf-text)] border border-[var(--tf-border-strong)]'
                            : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] border border-transparent'
                        }`}
                      >
                        <FolderInput
                          className="w-3.5 h-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {t.chromeImport.destExistingGroup}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-testid="chrome-import-dest-new"
                        aria-pressed={effectiveDestinationMode === 'new'}
                        onClick={() => setDestinationMode('new')}
                        className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm font-medium transition-colors duration-150 tf-press ${
                          effectiveDestinationMode === 'new'
                            ? 'bg-[var(--tf-card)] text-[var(--tf-text)] border border-[var(--tf-border-strong)]'
                            : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] border border-transparent'
                        }`}
                      >
                        <FolderPlus
                          className="w-3.5 h-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {t.chromeImport.destNewGroup}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {effectiveDestinationMode === 'existing' ? (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="chrome-import-target-folder"
                      className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                    >
                      {t.chromeImport.existingGroupLabel}
                    </label>
                    <select
                      ref={folderSelectRef}
                      id="chrome-import-target-folder"
                      data-testid="chrome-import-target-folder"
                      value={effectiveSelectedFolderId}
                      onChange={(e) => {
                        setSelectedFolderId(e.target.value);
                        if (errorMessage) clearError();
                      }}
                      className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 tf-text-body rounded-[var(--tf-radius-md)] bg-[var(--tf-card)] border border-[var(--tf-border-control)] text-[var(--tf-text)] focus:border-[var(--tf-accent)] transition-colors duration-150"
                    >
                      {folderOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label} ({opt.count})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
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

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 max-w-[292px] md:max-w-[232px] touch:max-w-[292px]">
                        <span
                          id="chrome-import-color-label"
                          className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                        >
                          {t.chromeImport.colorLabel}
                        </span>
                        <span className="tf-text-sm font-semibold text-[var(--tf-text)] truncate">
                          {t.board.colors[selectedColor]}
                        </span>
                      </div>
                      <ColorSwatchPicker
                        selectedColor={selectedColor}
                        onSelect={setSelectedColor}
                        getColorLabel={(cKey) => t.board.colors[cKey]}
                        groupAriaLabel={t.chromeImport.colorLabel}
                        surfaceBgVar="var(--tf-elevated)"
                        className="max-w-[292px] md:max-w-[232px] touch:max-w-[292px]"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {existingDuplicateCount > 0 && !isRestoringBackup && (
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
                    existingDuplicateCount,
                    reviewItems.find((item) => item.isExisting)
                      ?.existingGroupName || t.sidebar.allSavedTabs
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

            <details
              open={!hasReviewableLinks}
              className="group pt-2 border-t border-[var(--tf-border)]"
            >
              <summary className="list-none cursor-pointer flex items-center justify-between gap-2 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] tf-text-sm font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] select-none">
                <span className="inline-flex items-center gap-1.5">
                  <Bookmark
                    className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.chromeImport.moreImportToolsSummary}</span>
                </span>
                <ChevronDown
                  className="w-4 h-4 text-[var(--tf-text-muted)] transition-transform duration-150 group-open:rotate-180 shrink-0"
                  aria-hidden="true"
                />
              </summary>

              <div className="mt-3 space-y-3">
                <div className="space-y-1">
                  <div className="tf-text-sm font-semibold text-[var(--tf-text)] flex items-center gap-1.5">
                    <span>{t.chromeImport.extBookmarkTipTitle}</span>
                  </div>
                  <p className="tf-text-body text-[var(--tf-text-secondary)] max-w-[65ch]">
                    {formatShortcutCopy(
                      t.chromeImport.extBookmarkTipDesc,
                      isMac
                    )}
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
                        <Copy
                          className="w-3.5 h-3.5 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {copiedBookmarklet
                          ? t.bookmarklet.bookmarkletCopied
                          : t.bookmarklet.bookmarkletCopyCode}
                      </span>
                    </button>
                  </div>
                </section>
              </div>
            </details>
          </div>

          <div className="px-5 py-3.5 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] flex flex-wrap items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
            >
              {t.sidebar.cancel}
            </button>
            <button
              type="submit"
              disabled={isBusy}
              aria-busy={isBusy}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 disabled:opacity-50 transition-opacity duration-150 tf-press whitespace-nowrap shrink-0 max-w-full"
            >
              <IconSwap
                active={isBusy}
                idle={
                  effectiveDestinationMode === 'existing' ? (
                    <FolderInput className="w-4 h-4" />
                  ) : (
                    <FolderPlus className="w-4 h-4" />
                  )
                }
                busy={
                  <Loader2
                    className={`w-4 h-4${isBusy ? ' animate-spin' : ''}`}
                  />
                }
              />
              <span className="truncate">{submitLabel}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
