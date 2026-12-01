'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { FolderPlus, Rows2, Rows3 } from 'lucide-react';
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

export default function HomePage() {
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const fetchInitialData = useLinkStore((s) => s.fetchInitialData);
  const cardDensity = useLinkStore((s) => s.cardDensity);
  const setCardDensity = useLinkStore((s) => s.setCardDensity);
  const initCardDensity = useLinkStore((s) => s.initCardDensity);
  const { t } = useLanguageStore();
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportGroupModalOpen, setIsImportGroupModalOpen] = useState(false);
  const [modalDefaultStatus, setModalDefaultStatus] = useState<LinkStatus>(
    LinkStatus.UNREAD
  );
  const [modalDefaultFolderId, setModalDefaultFolderId] = useState<
    string | null
  >(null);

  useEffect(() => {
    initCardDensity();
    fetchInitialData();
  }, [initCardDensity, fetchInitialData]);

  const handleOpenAddModal = useCallback(
    (
      defaultStatus: LinkStatus = LinkStatus.UNREAD,
      defaultFolderId?: string
    ) => {
      setModalDefaultStatus(defaultStatus);
      setModalDefaultFolderId(defaultFolderId ?? null);
      setIsAddModalOpen(true);
    },
    []
  );

  const isPageModalOpen = isAddModalOpen || isImportGroupModalOpen;
  const isCompact = cardDensity === 'compact';

  return (
    <div
      suppressHydrationWarning
      className="h-dvh max-h-dvh w-full overflow-hidden flex flex-col bg-[var(--tf-canvas)] text-[var(--tf-text)] transition-colors duration-200"
    >
      <header
        inert={isPageModalOpen}
        className="shrink-0 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-1.5 sm:gap-2.5 lg:gap-3 px-2.5 sm:px-4 lg:px-6 py-2 sm:py-2.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] transition-colors duration-200"
      >
        <h1 className="m-0 flex items-center shrink-0 order-1">
          <a
            href="#all-groups"
            onClick={(e) => {
              e.preventDefault();
              setActiveFolderId(null);
            }}
            className="inline-flex items-center gap-1.5 sm:gap-2.5 text-sm sm:text-base font-bold tracking-tight text-[var(--tf-text)] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-lg"
          >
            <Image
              src={logoMark}
              alt="TabFlow Logo"
              width={32}
              height={32}
              priority
              loading="eager"
              fetchPriority="high"
              sizes="(max-width: 640px) 28px, 32px"
              referrerPolicy="no-referrer"
              className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 object-contain"
            />
            <span>TabFlow</span>
          </a>
        </h1>

        <div className="order-3 sm:order-2 sm:ml-auto w-full sm:w-auto flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 lg:gap-2.5">
          <div className="flex items-center gap-1.5 sm:gap-2 lg:gap-2.5">
            <button
              type="button"
              onClick={() => setIsImportGroupModalOpen(true)}
              aria-label={t.header.importTabGroupBtn}
              title={t.header.importTabGroupTitle}
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 md:px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--tf-border)] bg-[var(--tf-elevated)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] transition-colors whitespace-nowrap shrink-0"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[var(--tf-accent)] shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">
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
              className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-medium border bg-[var(--tf-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tf-accent)] transition-colors whitespace-nowrap shrink-0 ${
                isCompact
                  ? 'border-[var(--tf-border-strong)] text-[var(--tf-text)]'
                  : 'border-[var(--tf-border)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)]'
              }`}
            >
              {isCompact ? (
                <Rows3 className="w-3.5 h-3.5 text-[var(--tf-accent)] shrink-0" aria-hidden="true" />
              ) : (
                <Rows2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="sr-only lg:not-sr-only">
                {t.header.densityCompactLabel}
              </span>
            </button>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 lg:gap-2.5">
            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
        </div>

        <div className="order-2 sm:order-3 shrink-0">
          <AuthControl />
        </div>
      </header>

      {/* Main Workspace Container with @dnd-kit Context */}
      <WorkspaceDndProvider>
        <main
          inert={isPageModalOpen}
          className="relative flex-1 flex flex-row min-h-0 overflow-hidden"
        >
          <Sidebar />
          <KanbanBoard
            onOpenAddModal={handleOpenAddModal}
            onOpenImportModal={() => setIsImportGroupModalOpen(true)}
          />
        </main>
      </WorkspaceDndProvider>

      {/* Accessible Save Link Modal */}
      {isAddModalOpen && (
        <AddLinkModal
          isOpen={isAddModalOpen}
          defaultStatus={modalDefaultStatus}
          defaultFolderId={modalDefaultFolderId}
          onClose={() => setIsAddModalOpen(false)}
        />
      )}

      {/* Chrome Tab Group Import & Extension Bridge Modal */}
      {isImportGroupModalOpen && (
        <ChromeTabGroupModal
          isOpen={isImportGroupModalOpen}
          onClose={() => setIsImportGroupModalOpen(false)}
        />
      )}
    </div>
  );
}
