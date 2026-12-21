'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, X } from 'lucide-react';
import { useLanguageStore } from '@/store/useLanguageStore';
import { LinkItem } from '@/lib/types';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';
import { useAnimatedPresence } from '@/lib/usePresence';

export interface PendingOpenAllState {
  links: LinkItem[];
  groupName: string;
  returnFocusEl: HTMLElement | null;
}

export interface OpenAllConfirmModalProps {
  pendingOpenAll: PendingOpenAllState | null;
  onClose: () => void;
  onConfirm: (links: LinkItem[]) => void;
}

export function OpenAllConfirmModal({
  pendingOpenAll,
  onClose,
  onConfirm,
}: OpenAllConfirmModalProps) {
  const t = useLanguageStore((s) => s.t);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const isOpen = Boolean(pendingOpenAll);
  const [renderedOpenAll, setRenderedOpenAll] =
    useState<PendingOpenAllState | null>(null);

  useEffect(() => {
    if (pendingOpenAll) {
      returnFocusRef.current = pendingOpenAll.returnFocusEl;
      setRenderedOpenAll(pendingOpenAll);
    }
  }, [pendingOpenAll]);

  const closeWithFocusRestore = useCallback(() => {
    onClose();
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target) {
      // Wait two frames so app/page.tsx processes delta:-1 and clears inert on <main> before focusing.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (target.isConnected) {
            target.focus();
          }
        });
      });
    }
  }, [onClose]);

  useModalFocusTrap({
    isOpen,
    dialogRef: modalRef,
    onClose: closeWithFocusRestore,
    emitExternalModal: true,
  });

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const presence = useAnimatedPresence(isOpen, 140);
  const activeOpenAll = pendingOpenAll ?? renderedOpenAll;

  if (!presence.shouldRender || !activeOpenAll || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      role={presence.isClosing ? undefined : 'dialog'}
      aria-modal={presence.isClosing ? undefined : 'true'}
      aria-hidden={presence.isClosing || undefined}
      inert={presence.isClosing}
      aria-labelledby="confirm-open-all-title"
      aria-describedby="confirm-open-all-desc"
      data-testid="confirm-open-all-modal"
      data-state={presence.dataState}
      onClick={(e) => {
        if (!presence.isClosing && e.target === e.currentTarget) {
          closeWithFocusRestore();
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
        presence.isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={modalRef}
        onAnimationEnd={presence.handleAnimationEnd}
        className={`w-full max-w-sm rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          presence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id="confirm-open-all-title"
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <ExternalLink
              className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.board.confirmOpenAllTitle}</span>
          </h2>
          <button
            type="button"
            onClick={closeWithFocusRestore}
            aria-label={t.sidebar.closeConfirmAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 ease-out tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p
            id="confirm-open-all-desc"
            className="tf-text-body text-[var(--tf-text-secondary)] leading-relaxed"
          >
            {t.board.confirmOpenAllBody(
              activeOpenAll.links.length,
              activeOpenAll.groupName
            )}
          </p>

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={closeWithFocusRestore}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 ease-out tf-press"
            >
              {t.sidebar.cancel}
            </button>
            <button
              type="button"
              data-testid="confirm-open-all-submit-btn"
              onClick={() => {
                if (presence.isClosing) return;
                const linksToOpen = activeOpenAll.links;
                onConfirm(linksToOpen);
                closeWithFocusRestore();
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] transition-opacity duration-150 ease-out tf-press"
            >
              <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="tf-tabular">
                {t.board.confirmOpenAllBtn(activeOpenAll.links.length)}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
