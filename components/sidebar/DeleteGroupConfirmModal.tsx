'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Folder } from '@/lib/types';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export interface DeleteGroupConfirmModalProps {
  folder: Folder | null;
  subgroupCount: number;
  tabCount: number;
  onCancel: () => void;
  onConfirm: (folderId: string) => void | Promise<void>;
}

export function DeleteGroupConfirmModal({
  folder,
  subgroupCount,
  tabCount,
  onCancel,
  onConfirm,
}: DeleteGroupConfirmModalProps) {
  const { t } = useLanguageStore();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  const [snapshot, setSnapshot] = useState<{
    folder: Folder;
    subgroupCount: number;
    tabCount: number;
  } | null>(null);

  useEffect(() => {
    if (folder) {
      setSnapshot({ folder, subgroupCount, tabCount });
    }
  }, [folder, subgroupCount, tabCount]);

  const isOpen = Boolean(folder);
  const presence = useAnimatedPresence(isOpen, 140);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: onCancel,
    emitExternalModal: true,
  });

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const displayedFolder = folder ?? snapshot?.folder ?? null;
  const displayedSubgroupCount = folder
    ? subgroupCount
    : snapshot?.subgroupCount ?? 0;
  const displayedTabCount = folder ? tabCount : snapshot?.tabCount ?? 0;

  if (
    !presence.shouldRender ||
    !displayedFolder ||
    typeof document === 'undefined'
  ) {
    return null;
  }

  return createPortal(
    <div
      role={presence.isClosing ? undefined : 'dialog'}
      aria-modal={presence.isClosing ? undefined : true}
      aria-labelledby={
        presence.isClosing ? undefined : 'confirm-delete-group-title'
      }
      aria-hidden={presence.isClosing || undefined}
      inert={presence.isClosing}
      data-state={presence.dataState}
      onClick={(e) => {
        if (presence.isClosing) return;
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
        presence.isClosing ? 'tf-fade-out' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={presence.dataState}
        onAnimationEnd={presence.handleAnimationEnd}
        className={`w-full max-w-sm rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          presence.isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id="confirm-delete-group-title"
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <AlertTriangle
              className="w-4 h-4 text-[var(--tf-danger)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.sidebar.confirmDeleteTitle}</span>
          </h2>
          <button
            type="button"
            onClick={() => {
              if (presence.isClosing) return;
              onCancel();
            }}
            aria-label={t.sidebar.closeConfirmAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <p className="tf-text-body text-[var(--tf-text-secondary)]">
            {t.sidebar.confirmDeletePromptPrefix}{' '}
            <span className="font-semibold text-[var(--tf-text)]">
              {`"${displayedFolder.name}"`}
            </span>
            ?
          </p>

          {displayedSubgroupCount > 0 ? (
            <p className="tf-text-sm text-[var(--tf-danger)]">
              {t.sidebar.deleteSubgroupsWarning(
                displayedSubgroupCount,
                displayedTabCount
              )}
            </p>
          ) : displayedTabCount > 0 ? (
            <p className="tf-text-sm text-[var(--tf-danger)]">
              {t.sidebar.confirmDeleteWarning(displayedTabCount)}
            </p>
          ) : null}

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={() => {
                if (presence.isClosing) return;
                onCancel();
              }}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
            >
              {t.sidebar.keepGroupBtn}
            </button>
            <button
              type="button"
              onClick={() => {
                if (presence.isClosing) return;
                void onConfirm(displayedFolder.id);
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] hover:opacity-90 text-[var(--tf-danger-fg)] transition-opacity duration-150 tf-press"
            >
              <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.sidebar.confirmDeleteBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
