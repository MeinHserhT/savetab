'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  AlertTriangle,
  ChevronRight,
  FolderPlus,
  Image as ImageIcon,
  Keyboard,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useBackgroundStore } from '@/store/useBackgroundStore';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { IconSwap } from '@/components/IconSwap';

interface HeaderToolsMenuProps {
  onOpenImportModal: () => void;
  onOpenBackgroundModal: () => void;
  onOpenShortcutsModal?: () => void;
  onOpenHygieneStudio?: () => void;
  onPreloadImportModal?: () => void;
  onPreloadBackgroundModal?: () => void;
  onPreloadHygieneStudio?: () => void;
}

export function HeaderToolsMenu({
  onOpenImportModal,
  onOpenBackgroundModal,
  onOpenShortcutsModal,
  onOpenHygieneStudio,
  onPreloadImportModal,
  onPreloadBackgroundModal,
  onPreloadHygieneStudio,
}: HeaderToolsMenuProps) {
  const authUser = useLinkStore((s) => s.authUser);
  const cardDensity = useLinkStore((s) => s.cardDensity);
  const setCardDensity = useLinkStore((s) => s.setCardDensity);
  const autoTranslateCjk = useLinkStore((s) => s.autoTranslateCjk);
  const setAutoTranslateCjk = useLinkStore((s) => s.setAutoTranslateCjk);
  const clearLocalWorkspaceData = useLinkStore(
    (s) => s.clearLocalWorkspaceData
  );
  const mode = useThemeStore((s) => s.mode);
  const { t } = useLanguageStore();
  const bgKind = useBackgroundStore((s) => s.config.kind);

  const [isOpen, setIsOpen] = useState(false);
  const [isClearLocalOpen, setIsClearLocalOpen] = useState(false);
  const [isClearingLocal, setIsClearingLocal] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const clearDialogRef = useRef<HTMLDivElement>(null);
  const clearCancelBtnRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);
  const clearPresence = useAnimatedPresence(isClearLocalOpen, 140);

  const isCompact = cardDensity === 'compact';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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

  const closeClearLocalModal = useCallback((restoreFocus = true) => {
    setIsClearLocalOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (triggerRef.current?.isConnected) {
            triggerRef.current.focus();
          }
        });
      });
    }
  }, []);

  useEffect(() => {
    if (!isClearLocalOpen) return;
    const frame = requestAnimationFrame(() => {
      clearCancelBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isClearLocalOpen]);

  useModalFocusTrap({
    isOpen: isClearLocalOpen,
    dialogRef: clearDialogRef,
    onClose: () => {
      if (!isClearingLocal) {
        closeClearLocalModal(true);
      }
    },
    emitExternalModal: true,
  });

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

    const handleClosePopovers = () => {
      closeMenu(false);
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    window.addEventListener('tabflow:close-popovers', handleClosePopovers);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
      window.removeEventListener('tabflow:close-popovers', handleClosePopovers);
    };
  }, [isOpen, closeMenu]);

  const activeBackdropSummary =
    bgKind === 'none' ? t.background.presetNone : t.header.backgroundCustomHint;

  const handlePreloadMenuModals = () => {
    onPreloadBackgroundModal?.();
    onPreloadImportModal?.();
    onPreloadHygieneStudio?.();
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

  const handleOpenClearLocalModal = () => {
    triggerRef.current?.focus();
    setIsOpen(false);
    setIsClearLocalOpen(true);
  };

  const handleConfirmClearLocal = async () => {
    if (isClearingLocal) return;
    setIsClearingLocal(true);
    try {
      await clearLocalWorkspaceData();
      if (mountedRef.current) {
        closeClearLocalModal(true);
      }
    } finally {
      if (mountedRef.current) {
        setIsClearingLocal(false);
      }
    }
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
        className={`tf-menu-toggle w-[44px] h-[44px] md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:w-[44px] touch:h-[44px] touch:min-w-[44px] touch:min-h-[44px] rounded-[var(--tf-radius-md)] border transition-colors tf-press shrink-0 ${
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

      {shouldRender && (
        <div
          id="header-tools-dropdown"
          role={isClosing ? undefined : 'region'}
          aria-label={t.header.toolsMenuAria}
          aria-hidden={isClosing || undefined}
          inert={isClosing}
          data-testid="header-tools-menu"
          data-state={dataState}
          onAnimationEnd={handleAnimationEnd}
          className={`absolute right-0 mt-1.5 w-80 max-w-[calc(100vw-1.25rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover tf-popover-pop p-1 z-50 space-y-1 origin-top-right ${
            isClosing ? 'tf-pop-out' : 'tf-pop-in'
          }`}
        >
          <div className="pb-1.5 border-b border-[var(--tf-border)]">
            <button
              type="button"
              data-testid="background-customizer-trigger"
              onPointerEnter={onPreloadBackgroundModal}
              onFocus={onPreloadBackgroundModal}
              onClick={handleOpenBackground}
              title={t.header.backgroundTitle}
              className="group w-full min-h-[44px] px-2.5 py-2 rounded-[var(--tf-radius-md)] border border-[color-mix(in_srgb,var(--tf-accent)_42%,var(--tf-border-control))] bg-[var(--tf-accent-soft)] hover:bg-[var(--tf-accent-soft-hover)] hover:border-[var(--tf-accent)] flex items-center justify-between gap-2.5 text-left transition-[background-color,border-color] duration-150 ease-out tf-press"
            >
              <span className="inline-flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-10 h-7 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-canvas)] overflow-hidden shrink-0 inline-flex items-center justify-center">
                  <ImageIcon
                    className="w-4 h-4 text-[var(--tf-accent-text)]"
                    aria-hidden="true"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block tf-text-sm font-semibold text-[var(--tf-text)] leading-tight truncate">
                    {t.header.backgroundBtn}
                  </span>
                  <span className="block tf-text-sm text-[var(--tf-text-secondary)] leading-tight truncate mt-0.5">
                    {activeBackdropSummary}
                  </span>
                </span>
              </span>
              <ChevronRight
                className="w-4 h-4 text-[var(--tf-accent-text)] shrink-0 transition-transform duration-150 ease-out group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="space-y-1">
            <div className="px-2.5 py-1.5 flex items-center justify-between gap-3">
              <span className="tf-text-sm font-medium text-[var(--tf-text)] min-w-0 truncate">
                {t.header.cardDensityAria}
              </span>
              <div
                role="group"
                aria-label={t.header.cardDensityAria}
                data-testid="card-density-toggle"
                className="tf-segmented grid-cols-2 shrink-0"
              >
                <span
                  aria-hidden="true"
                  className={`tf-segmented-thumb ui-ease w-[calc(50%-2px)] ${
                    isCompact ? 'translate-x-full' : ''
                  }`}
                />
                <button
                  type="button"
                  data-testid="card-density-rich"
                  onClick={() => setCardDensity('rich')}
                  aria-pressed={!isCompact}
                  title={t.header.densitySwitchToComfortableTitle}
                  className={`tf-segmented-item min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 px-2.5 md:px-2 touch:px-2.5 tf-press ${
                    !isCompact
                      ? 'font-semibold text-[var(--tf-text)]'
                      : 'font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                  }`}
                >
                  <span>{t.header.cardDensityRichShort}</span>
                </button>
                <button
                  type="button"
                  data-testid="card-density-compact"
                  onClick={() => setCardDensity('compact')}
                  aria-pressed={isCompact}
                  title={t.header.densitySwitchToCompactTitle}
                  className={`tf-segmented-item min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 px-2.5 md:px-2 touch:px-2.5 tf-press ${
                    isCompact
                      ? 'font-semibold text-[var(--tf-text)]'
                      : 'font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                  }`}
                >
                  <span>{t.header.cardDensityCompactShort}</span>
                </button>
              </div>
            </div>

            <div className="px-2.5 py-1.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="tf-text-sm font-medium text-[var(--tf-text)]">
                  {t.header.toolsMenuSectionAppearance}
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

            <div className="px-2.5 py-1.5 pt-2 border-t border-[var(--tf-border)] flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <span
                  id="header-auto-cjk-label"
                  className="block tf-text-sm font-medium text-[var(--tf-text)] leading-snug"
                >
                  {t.header.autoTranslateCjk}
                </span>
                <p
                  id="header-auto-cjk-desc"
                  className="tf-text-sm text-[var(--tf-text-muted)] leading-snug"
                >
                  {t.header.autoTranslateCjkDesc}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                data-testid="auto-translate-cjk-switch"
                aria-checked={autoTranslateCjk}
                aria-labelledby="header-auto-cjk-label"
                aria-describedby="header-auto-cjk-desc"
                onClick={() => setAutoTranslateCjk(!autoTranslateCjk)}
                className="inline-flex items-center gap-2 min-w-[44px] min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2 py-1 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press shrink-0"
              >
                <span className="tf-text-sm font-medium text-[var(--tf-text)]">
                  {autoTranslateCjk
                    ? t.header.autoTranslateCjkOn
                    : t.header.autoTranslateCjkOff}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex items-center w-9 h-5 rounded-full p-0.5 transition-colors duration-150 ui-ease shrink-0 ${
                    autoTranslateCjk
                      ? 'bg-[var(--tf-accent)]'
                      : 'bg-[var(--tf-border-control)]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full bg-[var(--tf-accent-fg)] transition-transform duration-150 ease-out ui-ease ${
                      autoTranslateCjk ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </div>

          <div className="pt-1 mt-1 border-t border-[var(--tf-border)] space-y-1">
            <button
              type="button"
              data-testid="header-menu-import-btn"
              onPointerEnter={onPreloadImportModal}
              onFocus={onPreloadImportModal}
              onClick={handleOpenImport}
              title={t.header.importTabGroupTitle}
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-2 md:py-1.5 touch:py-2 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 flex items-center justify-center gap-2 tf-text-sm font-semibold transition-opacity tf-press"
            >
              <FolderPlus
                className="w-4 h-4 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t.header.importTabGroupBtn}</span>
            </button>

            {onOpenHygieneStudio && (
              <button
                type="button"
                data-testid="header-menu-hygiene-btn"
                onPointerEnter={onPreloadHygieneStudio}
                onFocus={onPreloadHygieneStudio}
                onClick={() => {
                  triggerRef.current?.focus();
                  setIsOpen(false);
                  onOpenHygieneStudio();
                }}
                title={t.header.hygieneStudioDesc}
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] flex items-center justify-between gap-2 tf-text-sm font-medium transition-colors tf-press"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Sparkles
                    className="w-3.5 h-3.5 text-[var(--tf-accent-text)] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{t.header.hygieneStudioBtn}</span>
                </span>
                <ChevronRight
                  className="w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0"
                  aria-hidden="true"
                />
              </button>
            )}

            {onOpenShortcutsModal && (
              <button
                type="button"
                data-testid="header-menu-shortcuts-btn"
                onClick={() => {
                  triggerRef.current?.focus();
                  setIsOpen(false);
                  onOpenShortcutsModal();
                }}
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] flex items-center justify-between gap-2 tf-text-sm font-medium transition-colors tf-press"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Keyboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t.header.shortcutsBtn}</span>
                </span>
                <kbd className="px-1.5 py-0.5 rounded-[var(--tf-radius-xs)] border border-[var(--tf-border)] bg-[var(--tf-surface)] tf-card-meta font-semibold text-[var(--tf-text-muted)]">
                  ?
                </kbd>
              </button>
            )}

            {!authUser && (
              <button
                type="button"
                data-testid="header-clear-local-data-btn"
                onClick={handleOpenClearLocalModal}
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1.5 rounded-[var(--tf-radius-md)] text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] border border-transparent hover:border-[var(--tf-danger-border)] flex items-center justify-center gap-1.5 tf-text-sm font-medium transition-colors tf-press"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t.header.clearLocalDataBtn}</span>
              </button>
            )}
          </div>

          <div className="pt-1 border-t border-[var(--tf-border)] px-2 flex items-center justify-center gap-3">
            <Link
              href="/privacy"
              onClick={() => closeMenu(false)}
              className="inline-flex items-center min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-1 tf-text-sm text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:underline transition-colors"
            >
              {t.header.privacyPolicy}
            </Link>
            <span aria-hidden="true" className="text-[var(--tf-border-strong)]">
              ·
            </span>
            <Link
              href="/terms"
              onClick={() => closeMenu(false)}
              className="inline-flex items-center min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-1 tf-text-sm text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:underline transition-colors"
            >
              {t.header.termsOfService}
            </Link>
          </div>
        </div>
      )}

      {clearPresence.shouldRender &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role={clearPresence.isClosing ? undefined : 'dialog'}
            aria-modal={clearPresence.isClosing ? undefined : true}
            aria-labelledby="clear-local-data-title"
            aria-hidden={clearPresence.isClosing || undefined}
            inert={clearPresence.isClosing}
            data-testid="clear-local-data-modal"
            data-state={clearPresence.dataState}
            onClick={(e) => {
              if (e.target === e.currentTarget && !isClearingLocal) {
                closeClearLocalModal(true);
              }
            }}
            className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
              clearPresence.isClosing
                ? 'tf-fade-out pointer-events-none'
                : 'tf-fade-in'
            }`}
          >
            <div
              ref={clearDialogRef}
              onAnimationEnd={clearPresence.handleAnimationEnd}
              className={`w-full max-w-sm rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
                clearPresence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
              }`}
            >
              <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
                <h2
                  id="clear-local-data-title"
                  className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
                >
                  <AlertTriangle
                    className="w-4 h-4 text-[var(--tf-danger)] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{t.header.clearLocalDataTitle}</span>
                </h2>
                <button
                  type="button"
                  disabled={isClearingLocal}
                  onClick={() => closeClearLocalModal(true)}
                  aria-label={t.auth.closeModalAria}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0 disabled:opacity-50"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className="tf-text-body text-[var(--tf-text-secondary)]">
                  {t.header.clearLocalDataWarning}
                </p>

                <div className="pt-1 flex items-center justify-end gap-2">
                  <button
                    ref={clearCancelBtnRef}
                    type="button"
                    disabled={isClearingLocal}
                    onClick={() => closeClearLocalModal(true)}
                    className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 md:py-1.5 touch:py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors tf-press disabled:opacity-50"
                  >
                    {t.header.keepLocalDataBtn}
                  </button>
                  <button
                    type="button"
                    data-testid="confirm-clear-local-data-btn"
                    disabled={isClearingLocal}
                    aria-busy={isClearingLocal}
                    onClick={() => void handleConfirmClearLocal()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 md:py-1.5 touch:py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] hover:opacity-90 text-[var(--tf-danger-fg)] transition-opacity tf-press disabled:opacity-50"
                  >
                    <IconSwap
                      active={isClearingLocal}
                      idle={<Trash2 className="w-4 h-4" aria-hidden="true" />}
                      busy={
                        <Loader2
                          className={`w-4 h-4 ${
                            isClearingLocal ? 'animate-spin' : ''
                          }`}
                          aria-hidden="true"
                        />
                      }
                    />
                    <span>
                      {isClearingLocal
                        ? t.header.clearingLocalData
                        : t.header.clearLocalDataConfirmBtn}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
