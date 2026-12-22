'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Check, Search, X } from 'lucide-react';
import logoMark from '../public/assets/aistudio/logo-mark.png';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Sidebar } from '@/components/Sidebar';
import { KanbanBoard } from '@/components/KanbanBoard';
import { WorkspaceDndProvider } from '@/components/WorkspaceDndProvider';
import { HeaderToolsMenu } from '@/components/HeaderToolsMenu';
import { AuthControl } from '@/components/AuthControl';
import {
  createRetryableModal,
  ModalErrorBoundary,
} from '@/components/ModalErrorBoundary';
import { validateUserUrlInput } from '@/lib/kanban-rules';
import {
  cleanTrackingUrl,
  stripTrailingUrlPunctuation,
} from '@/lib/url-cleaner';
import {
  type BoardStatusFilter,
  buildBoardFilterSearch,
  parseBoardFiltersFromSearch,
  pickNextTabGroupColor,
} from '@/lib/tab-ui-helpers';
import { LinkItem, LinkStatus } from '@/lib/types';
import type { ImportModalPrefill } from '@/components/ChromeTabGroupModal';
import {
  formatShortcutCopy,
  getModKey,
  useIsMacPlatform,
} from '@/lib/platform';

const HANDLED_QUERY_PARAMS = [
  'action',
  'add_url',
  'add_title',
  'share_url',
  'share_title',
  'share_text',
] as const;

const URL_IN_TEXT_REGEX = /https?:\/\/[^\s<>"'`]+/gi;

function extractFirstHttpUrl(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed) && !/\s/.test(trimmed)) {
    const cleanedDirect = cleanTrackingUrl(trimmed).url;
    const directCheck = validateUserUrlInput(cleanedDirect);
    if (directCheck.ok) return directCheck.url;
  }

  const matches = trimmed.match(URL_IN_TEXT_REGEX);
  if (!matches) return null;
  for (const match of matches) {
    const stripped = stripTrailingUrlPunctuation(match);
    const cleaned = cleanTrackingUrl(stripped).url;
    const check = validateUserUrlInput(cleaned);
    if (check.ok) return check.url;
  }
  return null;
}

const AddLinkModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/AddLinkModal')).AddLinkModal,
  }),
  { variant: 'modal' }
);
const EditLinkModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/EditLinkModal')).EditLinkModal,
  }),
  { variant: 'modal' }
);
const ChromeTabGroupModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/ChromeTabGroupModal'))
      .ChromeTabGroupModal,
  }),
  { variant: 'modal' }
);
const CommandPalette = createRetryableModal(
  async () => ({
    default: (await import('@/components/CommandPalette')).CommandPalette,
  }),
  { variant: 'palette' }
);
const BackgroundModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/BackgroundModal')).BackgroundModal,
  }),
  { variant: 'modal' }
);

function usePageModal(
  fallbackReturnFocusRef?: React.RefObject<HTMLElement | null>
) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const open = useCallback(() => {
    // Capture before React applies inert to <header>/<main> (which blurs activeElement).
    const active = document.activeElement;
    if (fallbackReturnFocusRef) {
      if (active instanceof HTMLElement && !active.closest('[role="dialog"]')) {
        returnFocusRef.current = active;
      } else if (fallbackReturnFocusRef.current) {
        returnFocusRef.current = fallbackReturnFocusRef.current;
      }
    } else {
      returnFocusRef.current = active instanceof HTMLElement ? active : null;
    }
    setHasOpened(true);
    setIsOpen(true);
  }, [fallbackReturnFocusRef]);

  const close = useCallback((restoreFocus = true) => {
    setIsOpen(false);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (restoreFocus && target) {
      requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus();
        }
      });
    }
  }, []);

  const abort = useCallback(() => {
    setHasOpened(false);
    close(true);
  }, [close]);

  return { isOpen, hasOpened, open, close, abort, returnFocusRef };
}

export default function HomePage() {
  const isLoading = useLinkStore((s) => s.isLoading);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const fetchInitialData = useLinkStore((s) => s.fetchInitialData);
  const initCardDensity = useLinkStore((s) => s.initCardDensity);
  const initAutoTranslateCjk = useLinkStore((s) => s.initAutoTranslateCjk);
  const initTheme = useThemeStore((s) => s.initTheme);
  const { t, initLanguage } = useLanguageStore();
  const isMac = useIsMacPlatform();
  const commandPalette = usePageModal();
  const addModal = usePageModal(commandPalette.returnFocusRef);
  const editModal = usePageModal();
  const importModal = usePageModal(commandPalette.returnFocusRef);
  const backgroundModal = usePageModal(commandPalette.returnFocusRef);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [externalModalCount, setExternalModalCount] = useState(0);
  const [modalDefaultStatus, setModalDefaultStatus] = useState<LinkStatus>(
    LinkStatus.UNREAD
  );
  const [modalDefaultFolderId, setModalDefaultFolderId] = useState<
    string | null
  >(null);
  const [editingLink, setEditingLink] = useState<LinkItem | null>(null);
  const [importPrefill, setImportPrefill] =
    useState<ImportModalPrefill | null>(null);
  const [statusFilter, setStatusFilter] = useState<BoardStatusFilter>('active');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [shareToastTitle, setShareToastTitle] = useState<string | null>(null);
  const mobileDrawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const handledQueryIntentRef = useRef(false);
  const hasHydratedUrlFiltersRef = useRef(false);
  const pendingUrlFolderIdRef = useRef<string | null>(null);
  const defaultSavedGroupNameRef = useRef(t.board.defaultSavedGroupName);

  useEffect(() => {
    defaultSavedGroupNameRef.current = t.board.defaultSavedGroupName;
  }, [t.board.defaultSavedGroupName]);

  const {
    isOpen: isCommandPaletteOpen,
    open: openCommandPalette,
    close: handleCloseCommandPalette,
  } = commandPalette;
  const { open: openAddModal, close: closeAddModal } = addModal;
  const {
    open: openImportModalRaw,
    close: closeImportModalRaw,
    abort: abortImportModalRaw,
  } = importModal;
  const { open: openEditModal } = editModal;

  const handleOpenImportModal = useCallback(
    (prefill?: ImportModalPrefill) => {
      setImportPrefill(prefill ?? null);
      openImportModalRaw();
    },
    [openImportModalRaw]
  );

  const handleCloseImportModal = useCallback(() => {
    setImportPrefill(null);
    closeImportModalRaw();
  }, [closeImportModalRaw]);

  const handleAbortImportModal = useCallback(() => {
    setImportPrefill(null);
    abortImportModalRaw();
  }, [abortImportModalRaw]);

  const handleHandoffAddToImport = useCallback(
    (prefill: ImportModalPrefill) => {
      closeAddModal(false);
      setImportPrefill(prefill);
      openImportModalRaw();
    },
    [closeAddModal, openImportModalRaw]
  );

  const shortcutHint = `${getModKey(isMac)}+K`;

  const preloadCommandPalette = useCallback(() => {
    void CommandPalette.preload();
  }, []);

  const preloadImportModal = useCallback(() => {
    void ChromeTabGroupModal.preload();
  }, []);

  const preloadBackgroundModal = useCallback(() => {
    void BackgroundModal.preload();
  }, []);

  const handleOpenMobileDrawer = useCallback(() => {
    setIsMobileDrawerOpen(true);
  }, []);

  useEffect(() => {
    initTheme();
    initLanguage();
    initCardDensity();
    initAutoTranslateCjk();
    fetchInitialData();
  }, [
    initTheme,
    initLanguage,
    initCardDensity,
    initAutoTranslateCjk,
    fetchInitialData,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const applyFiltersFromUrl = (isInitial: boolean) => {
      const parsed = parseBoardFiltersFromSearch(window.location.search);
      setStatusFilter(parsed.status);
      setActiveTagFilter(parsed.tag);
      if (isInitial) {
        pendingUrlFolderIdRef.current = parsed.folderId;
      } else {
        const folders = useLinkStore.getState().folders;
        const nextFolderId =
          parsed.folderId && folders.some((f) => f.id === parsed.folderId)
            ? parsed.folderId
            : null;
        setActiveFolderId(nextFolderId);
      }
    };

    if (!hasHydratedUrlFiltersRef.current) {
      hasHydratedUrlFiltersRef.current = true;
      applyFiltersFromUrl(true);
    }

    const handlePopState = () => {
      applyFiltersFromUrl(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setActiveFolderId]);

  useEffect(() => {
    if (isLoading || !hasHydratedUrlFiltersRef.current || typeof window === 'undefined') {
      return;
    }

    if (pendingUrlFolderIdRef.current !== null) {
      const requestedId = pendingUrlFolderIdRef.current;
      pendingUrlFolderIdRef.current = null;
      const exists = useLinkStore
        .getState()
        .folders.some((f) => f.id === requestedId);
      if (exists) {
        setActiveFolderId(requestedId);
        return;
      }
    }

    const nextSearch = buildBoardFilterSearch(window.location.search, {
      status: statusFilter,
      tag: activeTagFilter,
      folderId: activeFolderId,
    });
    if (nextSearch === window.location.search) return;

    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    try {
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Restricted history environment: keep filters working in state.
    }
  }, [isLoading, statusFilter, activeTagFilter, activeFolderId, setActiveFolderId]);

  useEffect(() => {
    const handleExternalModal = (event: Event) => {
      const delta = (event as CustomEvent<{ delta?: number }>).detail?.delta;
      if (delta === 1 || delta === -1) {
        setExternalModalCount((count) => Math.max(0, count + delta));
      }
    };
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    return () =>
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey || e.shiftKey) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (!isCommandPaletteOpen && document.querySelector('[role="dialog"]')) {
          return;
        }
        e.preventDefault();
        if (isCommandPaletteOpen) {
          handleCloseCommandPalette(true);
        } else {
          openCommandPalette();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCommandPaletteOpen, openCommandPalette, handleCloseCommandPalette]);

  const handleOpenAddModal = useCallback(
    (
      defaultStatus: LinkStatus = LinkStatus.UNREAD,
      defaultFolderId?: string
    ) => {
      setModalDefaultStatus(defaultStatus);
      setModalDefaultFolderId(defaultFolderId ?? null);
      openAddModal();
    },
    [openAddModal]
  );

  const handleOpenAddModalFromPalette = useCallback(() => {
    handleOpenAddModal(LinkStatus.UNREAD);
  }, [handleOpenAddModal]);

  const handleOpenEditModal = useCallback(
    (link: LinkItem) => {
      setEditingLink(link);
      openEditModal();
    },
    [openEditModal]
  );

  const handleFilterByTag = useCallback((tag: string) => {
    setActiveTagFilter(tag);
  }, []);

  useEffect(() => {
    if (isLoading || handledQueryIntentRef.current) return;
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const hasRelevantParam = HANDLED_QUERY_PARAMS.some((key) =>
      params.has(key)
    );
    if (!hasRelevantParam) return;

    handledQueryIntentRef.current = true;

    const action = params.get('action')?.trim().toLowerCase() ?? '';
    const addUrlParam = params.get('add_url');
    const shareUrlParam = params.get('share_url');
    const shareTextParam = params.get('share_text');
    const explicitTitle =
      params.get('add_title')?.trim() ||
      params.get('share_title')?.trim() ||
      '';

    const extractedUrl =
      extractFirstHttpUrl(addUrlParam) ??
      extractFirstHttpUrl(shareUrlParam) ??
      extractFirstHttpUrl(shareTextParam);

    let resolvedTitle = explicitTitle;
    if (!resolvedTitle && shareTextParam && extractedUrl) {
      const residual = shareTextParam
        .replace(URL_IN_TEXT_REGEX, '')
        .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
        .trim();
      if (residual && residual.length <= 200) {
        resolvedTitle = residual;
      }
    }

    for (const key of HANDLED_QUERY_PARAMS) {
      params.delete(key);
    }
    const remainingSearch = params.toString();
    const cleanUrl = `${window.location.pathname}${
      remainingSearch ? `?${remainingSearch}` : ''
    }${window.location.hash}`;
    try {
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // Restricted history environment: proceed without failing the action.
    }

    if (action === 'add') {
      handleOpenAddModal(LinkStatus.UNREAD);
      return;
    }

    if (action === 'search') {
      openCommandPalette();
      return;
    }

    if (!extractedUrl) return;

    void (async () => {
      const store = useLinkStore.getState();
      const targetFolder =
        (store.activeFolderId
          ? store.folders.find((f) => f.id === store.activeFolderId)
          : null) ??
        store.folders
          .filter((f) => !f.parent_id)
          .sort((a, b) => a.order_index - b.order_index)[0] ??
        store.folders[0] ??
        null;

      if (targetFolder) {
        const result = await store.addLinksBatchToFolder(targetFolder.id, [
          {
            url: extractedUrl,
            ...(resolvedTitle ? { title: resolvedTitle } : {}),
          },
        ]);
        if (result.added.length > 0) {
          const savedLink = result.added[0];
          if (targetFolder.collapsed) {
            void store.updateFolder(targetFolder.id, { collapsed: false });
          }
          store.highlightLink(savedLink.id);
          setShareToastTitle(
            savedLink.title || resolvedTitle || savedLink.domain
          );
        }
        return;
      }

      const createdFolder = await store.createFolderWithLinks({
        name: defaultSavedGroupNameRef.current,
        color: pickNextTabGroupColor(0),
        tabs: [
          {
            url: extractedUrl,
            ...(resolvedTitle ? { title: resolvedTitle } : {}),
          },
        ],
        focusInlineRename: false,
      });
      if (createdFolder) {
        const latestLinks = useLinkStore.getState().links;
        const savedLink = latestLinks.find(
          (l) => l.folder_id === createdFolder.id
        );
        if (savedLink) {
          useLinkStore.getState().highlightLink(savedLink.id);
        }
        setShareToastTitle(savedLink?.title || resolvedTitle || extractedUrl);
      }
    })();
  }, [isLoading, handleOpenAddModal, openCommandPalette]);

  useEffect(() => {
    if (!shareToastTitle) return;
    const timer = window.setTimeout(() => {
      setShareToastTitle(null);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [shareToastTitle]);

  const isPageModalOpen =
    addModal.isOpen ||
    editModal.isOpen ||
    importModal.isOpen ||
    commandPalette.isOpen ||
    backgroundModal.isOpen;
  const isAnyModalOpen = isPageModalOpen || externalModalCount > 0;

  return (
    <div
      suppressHydrationWarning
      className="h-dvh max-h-dvh w-full overflow-hidden flex flex-col bg-[var(--tf-canvas)] text-[var(--tf-text)] transition-colors duration-200"
    >
      <a href="#workspace-main" className="tf-skip-link">
        {t.header.skipToWorkspace}
      </a>

      <header
        inert={isAnyModalOpen}
        className="shrink-0 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-1.5 gap-y-0 sm:gap-2 md:gap-2.5 xl:gap-3.5 px-2 sm:px-3 md:px-4 xl:px-6 py-1.5 sm:py-0 sm:h-14 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] transition-colors duration-200"
      >
        <h1 className="m-0 flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setActiveFolderId(null)}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[44px] sm:min-h-0 touch:min-h-[44px] py-1 rounded-[var(--tf-radius-sm)] text-[var(--tf-text)] tf-press whitespace-nowrap shrink-0"
          >
            <Image
              src={logoMark}
              alt=""
              width={28}
              height={28}
              priority
              sizes="28px"
              referrerPolicy="no-referrer"
              className="w-6 h-6 sm:w-7 sm:h-7 shrink-0 object-contain"
            />
            <span className="tf-wordmark">TabFlow</span>
          </button>
        </h1>

        <div className="hidden sm:flex sm:ml-auto sm:w-auto min-w-0 items-center justify-end gap-2">
          <button
            type="button"
            data-testid="quick-search-trigger"
            onPointerEnter={preloadCommandPalette}
            onFocus={preloadCommandPalette}
            onClick={openCommandPalette}
            title={formatShortcutCopy(t.commandPalette.triggerTitle, isMac)}
            className="inline-flex items-center justify-between gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 sm:w-36 md:w-44 lg:w-56 xl:w-64 px-3 md:px-2.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors tf-press whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Search
                className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t.commandPalette.triggerLabel}</span>
            </span>
            <span
              aria-hidden="true"
              className="hidden md:inline tf-text-sm tf-tabular text-[var(--tf-text-muted)] shrink-0"
            >
              {shortcutHint}
            </span>
          </button>
        </div>

        <span
          aria-hidden="true"
          className="hidden sm:block w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <AuthControl />
          <HeaderToolsMenu
            onOpenImportModal={() => handleOpenImportModal()}
            onOpenBackgroundModal={backgroundModal.open}
            onPreloadImportModal={preloadImportModal}
            onPreloadBackgroundModal={preloadBackgroundModal}
          />
        </div>

        <div className="flex sm:hidden w-full min-w-0 items-center justify-between gap-2 pt-1.5 mt-1 border-t border-[var(--tf-border)]">
          <button
            type="button"
            data-testid="quick-search-trigger-mobile"
            onPointerEnter={preloadCommandPalette}
            onFocus={preloadCommandPalette}
            onClick={openCommandPalette}
            title={formatShortcutCopy(t.commandPalette.triggerTitle, isMac)}
            className="flex-1 inline-flex items-center justify-between gap-1.5 min-w-[44px] min-h-[44px] px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors tf-press whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Search
                className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t.commandPalette.triggerLabel}</span>
            </span>
          </button>
        </div>
      </header>

      <WorkspaceDndProvider>
        <main
          id="workspace-main"
          tabIndex={-1}
          inert={isAnyModalOpen}
          className="relative flex-1 flex flex-row min-h-0 overflow-hidden"
        >
          <Sidebar
            isMobileDrawerOpen={isMobileDrawerOpen}
            onMobileDrawerOpenChange={setIsMobileDrawerOpen}
            mobileDrawerTriggerRef={mobileDrawerTriggerRef}
          />
          <KanbanBoard
            onOpenAddModal={handleOpenAddModal}
            onEditLink={handleOpenEditModal}
            onOpenImportModal={handleOpenImportModal}
            isMobileDrawerOpen={isMobileDrawerOpen}
            onOpenMobileDrawer={handleOpenMobileDrawer}
            mobileDrawerTriggerRef={mobileDrawerTriggerRef}
            activeTagFilter={activeTagFilter}
            onActiveTagFilterChange={setActiveTagFilter}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
          />
        </main>
      </WorkspaceDndProvider>

      {shareToastTitle && (
        <div
          role="status"
          aria-live="polite"
          data-testid="share-target-imported-toast"
          className="fixed bottom-5 right-4 sm:right-6 z-40 max-w-[min(24rem,calc(100vw-2rem))] px-3.5 py-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover tf-pop-in flex items-center gap-2.5"
        >
          <Check
            className="w-4 h-4 text-[var(--tf-accent-text)] shrink-0"
            aria-hidden="true"
          />
          <span className="tf-text-sm font-medium min-w-0 flex-1 truncate">
            {t.bookmarklet.shareTargetImported(shareToastTitle)}
          </span>
          <button
            type="button"
            onClick={() => setShareToastTitle(null)}
            aria-label={t.board.dismissNoticeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -my-2 -mr-2 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:-my-2 touch:-mr-2 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {addModal.hasOpened && (
        <ModalErrorBoundary onClose={addModal.abort}>
          <AddLinkModal
            isOpen={addModal.isOpen}
            defaultStatus={modalDefaultStatus}
            defaultFolderId={modalDefaultFolderId}
            onClose={addModal.close}
            onHandoffToImportModal={handleHandoffAddToImport}
          />
        </ModalErrorBoundary>
      )}

      {editModal.hasOpened && (
        <ModalErrorBoundary onClose={editModal.abort}>
          <EditLinkModal
            isOpen={editModal.isOpen}
            link={editingLink}
            onClose={editModal.close}
          />
        </ModalErrorBoundary>
      )}

      {importModal.hasOpened && (
        <ModalErrorBoundary onClose={handleAbortImportModal}>
          <ChromeTabGroupModal
            isOpen={importModal.isOpen}
            initialText={importPrefill?.initialText}
            initialHtml={importPrefill?.initialHtml}
            defaultFolderId={importPrefill?.defaultFolderId}
            onClose={handleCloseImportModal}
          />
        </ModalErrorBoundary>
      )}

      {commandPalette.hasOpened && (
        <ModalErrorBoundary onClose={commandPalette.abort}>
          <CommandPalette
            isOpen={isCommandPaletteOpen}
            onClose={handleCloseCommandPalette}
            onOpenBackgroundModal={backgroundModal.open}
            onOpenAddModal={handleOpenAddModalFromPalette}
            onOpenImportModal={() => handleOpenImportModal()}
            onFilterByTag={handleFilterByTag}
          />
        </ModalErrorBoundary>
      )}

      {backgroundModal.hasOpened && (
        <ModalErrorBoundary onClose={backgroundModal.abort}>
          <BackgroundModal
            isOpen={backgroundModal.isOpen}
            onClose={backgroundModal.close}
          />
        </ModalErrorBoundary>
      )}
    </div>
  );
}

