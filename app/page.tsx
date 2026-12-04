'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { FolderPlus, Image as ImageIcon, Rows2, Rows3, Search } from 'lucide-react';
import logoMark from '../public/assets/aistudio/logo-mark.png';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Sidebar } from '@/components/Sidebar';
import { KanbanBoard } from '@/components/KanbanBoard';
import { WorkspaceDndProvider } from '@/components/WorkspaceDndProvider';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { AuthControl } from '@/components/AuthControl';
import { LinkStatus } from '@/lib/types';

const AddLinkModal = dynamic(
  () => import('@/components/AddLinkModal').then((m) => m.AddLinkModal),
  { ssr: false }
);
const ChromeTabGroupModal = dynamic(
  () =>
    import('@/components/ChromeTabGroupModal').then(
      (m) => m.ChromeTabGroupModal
    ),
  { ssr: false }
);
const CommandPalette = dynamic(
  () => import('@/components/CommandPalette').then((m) => m.CommandPalette),
  { ssr: false }
);
const BackgroundModal = dynamic(
  () => import('@/components/BackgroundModal').then((m) => m.BackgroundModal),
  { ssr: false }
);

export default function HomePage() {
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const fetchInitialData = useLinkStore((s) => s.fetchInitialData);
  const cardDensity = useLinkStore((s) => s.cardDensity);
  const setCardDensity = useLinkStore((s) => s.setCardDensity);
  const initCardDensity = useLinkStore((s) => s.initCardDensity);
  const { t } = useLanguageStore();
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportGroupModalOpen, setIsImportGroupModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isBackgroundModalOpen, setIsBackgroundModalOpen] = useState(false);
  const [externalModalCount, setExternalModalCount] = useState(0);
  const [shortcutHint, setShortcutHint] = useState<'Ctrl+K' | '⌘K'>('Ctrl+K');
  const [modalDefaultStatus, setModalDefaultStatus] = useState<LinkStatus>(
    LinkStatus.UNREAD
  );
  const [modalDefaultFolderId, setModalDefaultFolderId] = useState<
    string | null
  >(null);
  const paletteReturnFocusRef = useRef<HTMLElement | null>(null);
  const addModalReturnFocusRef = useRef<HTMLElement | null>(null);
  const importModalReturnFocusRef = useRef<HTMLElement | null>(null);
  const backgroundModalReturnFocusRef = useRef<HTMLElement | null>(null);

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
    initCardDensity();
    fetchInitialData();
  }, [initCardDensity, fetchInitialData]);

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
  const isCompact = cardDensity === 'compact';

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
        className="shrink-0 flex flex-wrap md:flex-nowrap items-center justify-between gap-x-2 gap-y-0 md:gap-2.5 xl:gap-4 px-2.5 md:px-4 xl:px-6 py-1.5 md:py-0 md:h-14 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] transition-colors duration-200"
      >
        <h1 className="m-0 flex items-center shrink-0 order-1">
          <a
            href="#all-groups"
            onClick={(e) => {
              e.preventDefault();
              setActiveFolderId(null);
            }}
            className="inline-flex items-center gap-2 min-h-[44px] md:min-h-0 py-1 rounded-[var(--tf-radius-sm)] text-[var(--tf-text)] whitespace-nowrap shrink-0"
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
              className="w-7 h-7 shrink-0 object-contain"
            />
            <span className="tf-wordmark">TabFlow</span>
          </a>
        </h1>

        <div className="order-3 md:order-2 md:ml-auto w-full md:w-auto min-w-0 flex items-center justify-between md:justify-end gap-2 md:gap-2.5 xl:gap-4 pt-1.5 mt-1 border-t border-[var(--tf-border)] md:pt-0 md:mt-0 md:border-t-0">
          <div className="flex items-center gap-1 lg:gap-1.5 min-w-0">
            <button
              type="button"
              data-testid="quick-search-trigger"
              onClick={openCommandPalette}
              title={t.commandPalette.triggerTitle}
              className="inline-flex items-center justify-center lg:justify-between gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 lg:w-44 xl:w-56 lg:px-2 xl:px-2.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors tf-press whitespace-nowrap shrink-0"
            >
              <span className="inline-flex items-center gap-1.5 xl:gap-2 min-w-0">
                <Search
                  className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
                  aria-hidden="true"
                />
                <span className="sr-only lg:not-sr-only truncate">
                  {t.commandPalette.triggerLabel}
                </span>
              </span>
              <span
                aria-hidden="true"
                className="hidden lg:inline tf-text-sm tf-tabular text-[var(--tf-text-muted)] shrink-0"
              >
                {shortcutHint}
              </span>
            </button>

            <button
              type="button"
              onClick={handleOpenImportModal}
              aria-label={t.header.importTabGroupBtn}
              title={t.header.importTabGroupTitle}
              className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-8 md:px-2 xl:px-2.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-transparent hover:border-[var(--tf-border-control)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] transition-colors tf-press whitespace-nowrap shrink-0"
            >
              <FolderPlus
                className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                aria-hidden="true"
              />
              <span className="hidden lg:inline">
                {t.header.importTabGroupBtn}
              </span>
            </button>

            <button
              type="button"
              data-testid="card-density-toggle"
              aria-pressed={isCompact}
              title={
                isCompact
                  ? t.header.densitySwitchToComfortableTitle
                  : t.header.densitySwitchToCompactTitle
              }
              onClick={() => setCardDensity(isCompact ? 'rich' : 'compact')}
              className={`inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-8 md:px-2 xl:px-2.5 rounded-[var(--tf-radius-md)] tf-text-sm border transition-colors tf-press whitespace-nowrap shrink-0 ${
                isCompact
                  ? 'border-[var(--tf-border-strong)] bg-[var(--tf-card)] text-[var(--tf-text)] font-semibold'
                  : 'border-transparent hover:border-[var(--tf-border-control)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] font-medium'
              }`}
            >
              {isCompact ? (
                <Rows3
                  className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <Rows2
                  className="w-4 h-4 shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="sr-only xl:not-sr-only">
                {t.header.densityCompactLabel}
              </span>
            </button>

            <button
              type="button"
              data-testid="background-customizer-trigger"
              onClick={handleOpenBackgroundModal}
              aria-label={t.header.backgroundBtn}
              title={t.header.backgroundTitle}
              className="hidden sm:inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-8 md:px-2 xl:px-2.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-transparent hover:border-[var(--tf-border-control)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] transition-colors tf-press whitespace-nowrap shrink-0"
            >
              <ImageIcon
                className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                aria-hidden="true"
              />
              <span className="hidden xl:inline">{t.header.backgroundBtn}</span>
            </button>
          </div>

          <span
            aria-hidden="true"
            className="hidden md:block w-px h-5 bg-[var(--tf-border)] shrink-0"
          />

          <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
        </div>

        <span
          aria-hidden="true"
          className="hidden md:block md:order-3 w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <div className="order-2 md:order-4 shrink-0">
          <AuthControl />
        </div>
      </header>

      <WorkspaceDndProvider>
        <main
          id="workspace-main"
          tabIndex={-1}
          inert={isAnyModalOpen}
          className="relative flex-1 flex flex-row min-h-0 overflow-hidden"
        >
          <Sidebar />
          <KanbanBoard
            onOpenAddModal={handleOpenAddModal}
            onOpenImportModal={handleOpenImportModal}
            onOpenBackgroundModal={handleOpenBackgroundModal}
          />
        </main>
      </WorkspaceDndProvider>

      {isAddModalOpen && (
        <AddLinkModal
          isOpen={isAddModalOpen}
          defaultStatus={modalDefaultStatus}
          defaultFolderId={modalDefaultFolderId}
          onClose={handleCloseAddModal}
        />
      )}

      {isImportGroupModalOpen && (
        <ChromeTabGroupModal
          isOpen={isImportGroupModalOpen}
          onClose={handleCloseImportModal}
        />
      )}

      {isCommandPaletteOpen && (
        <CommandPalette
          isOpen={isCommandPaletteOpen}
          onClose={handleCloseCommandPalette}
          onOpenBackgroundModal={handleOpenBackgroundModal}
        />
      )}

      {isBackgroundModalOpen && (
        <BackgroundModal
          isOpen={isBackgroundModalOpen}
          onClose={handleCloseBackgroundModal}
        />
      )}
    </div>
  );
}
