'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Search } from 'lucide-react';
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
import { LinkStatus } from '@/lib/types';

const AddLinkModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/AddLinkModal')).AddLinkModal,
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

export default function HomePage() {
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const fetchInitialData = useLinkStore((s) => s.fetchInitialData);
  const initCardDensity = useLinkStore((s) => s.initCardDensity);
  const initTheme = useThemeStore((s) => s.initTheme);
  const { t, initLanguage } = useLanguageStore();
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportGroupModalOpen, setIsImportGroupModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isBackgroundModalOpen, setIsBackgroundModalOpen] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [externalModalCount, setExternalModalCount] = useState(0);
  const [shortcutHint, setShortcutHint] = useState<'Ctrl+K' | '⌘K'>('Ctrl+K');
  const [modalDefaultStatus, setModalDefaultStatus] = useState<LinkStatus>(
    LinkStatus.UNREAD
  );
  const [modalDefaultFolderId, setModalDefaultFolderId] = useState<
    string | null
  >(null);
  const mobileDrawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const paletteReturnFocusRef = useRef<HTMLElement | null>(null);
  const addModalReturnFocusRef = useRef<HTMLElement | null>(null);
  const importModalReturnFocusRef = useRef<HTMLElement | null>(null);
  const backgroundModalReturnFocusRef = useRef<HTMLElement | null>(null);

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

  const openCommandPalette = useCallback(() => {
    // Capture before React applies inert to <header>/<main> (which blurs activeElement).
    paletteReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setIsCommandPaletteOpen(true);
  }, []);

  const handleCloseCommandPalette = useCallback((restoreFocus = true) => {
    setIsCommandPaletteOpen(false);
    const target = paletteReturnFocusRef.current;
    paletteReturnFocusRef.current = null;
    if (restoreFocus && target) {
      requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus();
        }
      });
    }
  }, []);

  useEffect(() => {
    initTheme();
    initLanguage();
    initCardDensity();
    fetchInitialData();
  }, [initTheme, initLanguage, initCardDensity, fetchInitialData]);

  useEffect(() => {
    if (
      typeof navigator !== 'undefined' &&
      /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
    ) {
      setShortcutHint('⌘K');
    }
  }, []);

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
      addModalReturnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setModalDefaultStatus(defaultStatus);
      setModalDefaultFolderId(defaultFolderId ?? null);
      setIsAddModalOpen(true);
    },
    []
  );

  const handleCloseAddModal = useCallback(() => {
    setIsAddModalOpen(false);
    const target = addModalReturnFocusRef.current;
    addModalReturnFocusRef.current = null;
    if (target) {
      requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus();
        }
      });
    }
  }, []);

  const handleOpenImportModal = useCallback(() => {
    importModalReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setIsImportGroupModalOpen(true);
  }, []);

  const handleCloseImportModal = useCallback(() => {
    setIsImportGroupModalOpen(false);
    const target = importModalReturnFocusRef.current;
    importModalReturnFocusRef.current = null;
    if (target) {
      requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus();
        }
      });
    }
  }, []);

  const handleOpenBackgroundModal = useCallback(() => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      !active.closest('[role="dialog"]')
    ) {
      backgroundModalReturnFocusRef.current = active;
    } else if (paletteReturnFocusRef.current) {
      backgroundModalReturnFocusRef.current = paletteReturnFocusRef.current;
    }
    setIsBackgroundModalOpen(true);
  }, []);

  const handleCloseBackgroundModal = useCallback(() => {
    setIsBackgroundModalOpen(false);
    const target = backgroundModalReturnFocusRef.current;
    backgroundModalReturnFocusRef.current = null;
    if (target) {
      requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus();
        }
      });
    }
  }, []);

  const isPageModalOpen =
    isAddModalOpen ||
    isImportGroupModalOpen ||
    isCommandPaletteOpen ||
    isBackgroundModalOpen;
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
        <h1 className="m-0 flex items-center shrink-0 order-1">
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
              fetchPriority="high"
              sizes="28px"
              referrerPolicy="no-referrer"
              className="w-6 h-6 sm:w-7 sm:h-7 shrink-0 object-contain"
            />
            <span className="tf-wordmark">TabFlow</span>
          </button>
        </h1>

        <div className="order-3 sm:order-2 sm:ml-auto w-full sm:w-auto min-w-0 flex items-center justify-between sm:justify-end gap-2 pt-1.5 mt-1 border-t border-[var(--tf-border)] sm:pt-0 sm:mt-0 sm:border-t-0">
          <button
            type="button"
            data-testid="quick-search-trigger"
            onPointerEnter={preloadCommandPalette}
            onFocus={preloadCommandPalette}
            onClick={openCommandPalette}
            title={t.commandPalette.triggerTitle}
            className="flex-1 sm:flex-initial inline-flex items-center justify-between gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-8 touch:min-w-[44px] touch:min-h-[44px] touch:h-11 sm:w-36 md:w-44 lg:w-56 xl:w-64 px-3 md:px-2.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors tf-press whitespace-nowrap"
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
          className="hidden sm:block sm:order-3 w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <div className="order-2 sm:order-4 flex items-center gap-1.5 sm:gap-2 shrink-0">
          <AuthControl />
          <HeaderToolsMenu
            onOpenImportModal={handleOpenImportModal}
            onOpenBackgroundModal={handleOpenBackgroundModal}
            onPreloadImportModal={preloadImportModal}
            onPreloadBackgroundModal={preloadBackgroundModal}
          />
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
            onOpenImportModal={handleOpenImportModal}
            isMobileDrawerOpen={isMobileDrawerOpen}
            onOpenMobileDrawer={handleOpenMobileDrawer}
            mobileDrawerTriggerRef={mobileDrawerTriggerRef}
          />
        </main>
      </WorkspaceDndProvider>

      {isAddModalOpen && (
        <ModalErrorBoundary onClose={handleCloseAddModal}>
          <AddLinkModal
            isOpen={isAddModalOpen}
            defaultStatus={modalDefaultStatus}
            defaultFolderId={modalDefaultFolderId}
            onClose={handleCloseAddModal}
          />
        </ModalErrorBoundary>
      )}

      {isImportGroupModalOpen && (
        <ModalErrorBoundary onClose={handleCloseImportModal}>
          <ChromeTabGroupModal
            isOpen={isImportGroupModalOpen}
            onClose={handleCloseImportModal}
          />
        </ModalErrorBoundary>
      )}

      {isCommandPaletteOpen && (
        <ModalErrorBoundary onClose={handleCloseCommandPalette}>
          <CommandPalette
            isOpen={isCommandPaletteOpen}
            onClose={handleCloseCommandPalette}
            onOpenBackgroundModal={handleOpenBackgroundModal}
          />
        </ModalErrorBoundary>
      )}

      {isBackgroundModalOpen && (
        <ModalErrorBoundary onClose={handleCloseBackgroundModal}>
          <BackgroundModal
            isOpen={isBackgroundModalOpen}
            onClose={handleCloseBackgroundModal}
          />
        </ModalErrorBoundary>
      )}
    </div>
  );
}
