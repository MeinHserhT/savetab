'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FolderPlus,
  Image as ImageIcon,
  Rows2,
  Rows3,
} from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useBackgroundStore } from '@/store/useBackgroundStore';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

interface HeaderToolsMenuProps {
  onOpenImportModal: () => void;
  onOpenBackgroundModal: () => void;
  onPreloadImportModal?: () => void;
  onPreloadBackgroundModal?: () => void;
}

export function HeaderToolsMenu({
  onOpenImportModal,
  onOpenBackgroundModal,
  onPreloadImportModal,
  onPreloadBackgroundModal,
}: HeaderToolsMenuProps) {
  const cardDensity = useLinkStore((s) => s.cardDensity);
  const setCardDensity = useLinkStore((s) => s.setCardDensity);
  const mode = useThemeStore((s) => s.mode);
  const { t } = useLanguageStore();
  const bgConfig = useBackgroundStore((s) => s.config);

  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const isCompact = cardDensity === 'compact';

  const closeMenu = useCallback((restoreFocus = false) => {
    setIsOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (triggerRef.current?.isConnected) {
          triggerRef.current.focus();
        }
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current?.contains(target)) {
        return;
      }
      closeMenu(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        closeMenu(false);
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    };

    const handleExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        closeMenu(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
    };
  }, [isOpen, closeMenu]);

  const activeBackdropSummary =
    bgConfig.kind === 'none'
      ? t.background.presetNone
      : bgConfig.kind === 'preset'
      ? bgConfig.presetId === 'crimson-citadel'
        ? t.background.presetCrimsonCitadel
        : bgConfig.presetId === 'crimson-shrine'
        ? t.background.presetCrimsonShrine
        : t.background.presetInkPeaks
      : t.header.backgroundCustomHint;

  const handlePreloadMenuModals = () => {
    onPreloadBackgroundModal?.();
    onPreloadImportModal?.();
  };

  const handleOpenImport = () => {
    // Focus trigger before unmounting menu so closing the modal returns focus cleanly.
    triggerRef.current?.focus();
    setIsOpen(false);
    onOpenImportModal();
  };

  const handleOpenBackground = () => {
    triggerRef.current?.focus();
    setIsOpen(false);
    onOpenBackgroundModal();
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="header-tools-trigger"
        data-open={isOpen ? 'true' : 'false'}
        aria-expanded={isOpen}
        aria-controls="header-tools-dropdown"
        aria-label={t.header.toolsMenuAria}
        onPointerEnter={handlePreloadMenuModals}
        onFocus={handlePreloadMenuModals}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`tf-menu-toggle w-[44px] h-[44px] md:w-8 md:h-8 touch:w-[44px] touch:h-[44px] touch:min-w-[44px] touch:min-h-[44px] rounded-[var(--tf-radius-md)] border transition-colors tf-press shrink-0 ${
          isOpen
            ? 'border-[var(--tf-border-strong)] bg-[var(--tf-card-hover)]'
            : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:border-[var(--tf-border-strong)] hover:bg-[var(--tf-card-hover)]'
        }`}
      >
        <span className="tf-menu-toggle-bars" aria-hidden="true">
          <span className="ui-ease" />
          <span className="ui-ease" />
          <span className="ui-ease" />
        </span>
      </button>

      {isOpen && (
        <div
          id="header-tools-dropdown"
          role="region"
          aria-label={t.header.toolsMenuAria}
          data-testid="header-tools-menu"
          className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-1.25rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover p-2 z-50 space-y-2 tf-pop-in origin-top-right"
        >
          <div className="space-y-1">
            <button
              type="button"
              data-testid="background-customizer-trigger"
              onPointerEnter={onPreloadBackgroundModal}
              onFocus={onPreloadBackgroundModal}
              onClick={handleOpenBackground}
              title={t.header.backgroundTitle}
              className="w-full min-h-[44px] md:min-h-[36px] touch:min-h-[44px] px-2.5 py-2 md:py-1.5 touch:py-2 rounded-[var(--tf-radius-md)] flex items-center justify-between gap-2.5 text-left tf-text-sm font-medium text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press"
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <ImageIcon
                  className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">{t.header.backgroundBtn}</span>
              </span>
              <span className="tf-text-sm text-[var(--tf-text-muted)] truncate max-w-[116px] shrink-0">
                {activeBackdropSummary}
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
              className="w-full min-h-[44px] md:min-h-[36px] touch:min-h-[44px] px-2.5 py-2 md:py-1.5 touch:py-2 rounded-[var(--tf-radius-md)] flex items-center justify-between gap-2.5 text-left tf-text-sm font-medium text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press"
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                {isCompact ? (
                  <Rows3
                    className="w-4 h-4 text-[var(--tf-accent)] shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <Rows2
                    className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{t.header.densityMenuLabel}</span>
              </span>
              <span
                className={`px-2 py-0.5 rounded-[var(--tf-radius-sm)] tf-text-sm font-semibold border shrink-0 ${
                  isCompact
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)]'
                }`}
              >
                {isCompact ? t.header.densityOnState : t.header.densityOffState}
              </span>
            </button>

            <div className="px-2.5 py-1.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="tf-text-sm font-medium text-[var(--tf-text)]">
                  {t.theme.selectorAria}
                </p>
                <p className="tf-text-sm text-[var(--tf-text-muted)]">
                  {mode === 'dark' ? t.theme.darkLabel : t.theme.lightLabel}
                </p>
              </div>
              <ThemeSwitcher />
            </div>

            <div className="px-2.5 py-1.5 flex items-center justify-between gap-3">
              <span className="tf-text-sm font-medium text-[var(--tf-text)]">
                {t.header.languageLabel}
              </span>
              <LanguageSwitcher />
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--tf-border)]">
            <button
              type="button"
              data-testid="header-menu-import-btn"
              onPointerEnter={onPreloadImportModal}
              onFocus={onPreloadImportModal}
              onClick={handleOpenImport}
              title={t.header.importTabGroupTitle}
              className="w-full min-h-[44px] touch:min-h-[44px] px-3 py-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] hover:bg-[color-mix(in_srgb,var(--tf-accent)_22%,transparent)] flex items-center justify-center gap-2 tf-text-sm font-semibold transition-colors tf-press"
            >
              <FolderPlus
                className="w-4 h-4 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t.header.importTabGroupBtn}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
