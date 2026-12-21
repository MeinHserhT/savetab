'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Link2, Loader2, Plus, Upload, X } from 'lucide-react';
import { IconSwap } from '@/components/IconSwap';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { LinkStatus } from '@/lib/types';
import { validateUserUrlInput } from '@/lib/kanban-rules';
import { cleanTrackingUrl } from '@/lib/url-cleaner';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';
import { snapshotDataTransfer } from '@/components/kanban/board-drop-utils';
import type { ImportModalPrefill } from '@/components/ChromeTabGroupModal';

interface AddLinkModalProps {
  isOpen: boolean;
  defaultStatus?: LinkStatus;
  defaultFolderId?: string | null;
  onClose: () => void;
  onHandoffToImportModal?: (prefill: ImportModalPrefill) => void;
}

export function AddLinkModal({
  isOpen,
  defaultStatus = LinkStatus.UNREAD,
  defaultFolderId = null,
  onClose,
  onHandoffToImportModal,
}: AddLinkModalProps) {
  const folders = useLinkStore((s) => s.folders);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const addLink = useLinkStore((s) => s.addLink);
  const errorMessage = useLinkStore((s) => s.errorMessage);
  const clearError = useLinkStore((s) => s.clearError);
  const { t } = useLanguageStore();

  const [url, setUrl] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isOpenRef = useRef(isOpen);
  const mountedRef = useRef(true);

  const targetFolderId =
    defaultFolderId ?? activeFolderId ?? folders[0]?.id ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleClose = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsSaving(false);
    clearError();
    setValidationError(null);
    setShake(false);
    onClose();
  }, [clearError, onClose]);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      return;
    }
    clearError();
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, [isOpen, clearError]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: handleClose,
  });

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  if (!shouldRender) return null;

  const saveUrl = async (rawUrl: string, providedTitle?: string) => {
    if (isSaving) return;
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setValidationError(t.addModal.errEmptyUrl);
      setShake(true);
      return;
    }

    setIsSaving(true);
    let controller: AbortController | null = null;
    try {
      let urlToSave = trimmed;
      let titleToSave = providedTitle;
      if (/\s/.test(trimmed)) {
        const { parseTabGroupFromTextOrHtml } = await import(
          '@/lib/tab-group-drop'
        );
        if (!isOpenRef.current) return;
        const parsed = parseTabGroupFromTextOrHtml(trimmed).tabs[0];
        if (parsed?.url) {
          urlToSave = parsed.url;
          if (!titleToSave && parsed.title) {
            titleToSave = parsed.title;
          }
        }
      }

      const cleanedUrl = cleanTrackingUrl(urlToSave).url;
      const validated = validateUserUrlInput(cleanedUrl);
      if (!validated.ok) {
        setValidationError(
          validated.reason === 'empty'
            ? t.addModal.errEmptyUrl
            : validated.reason === 'too-long'
            ? t.storeErrors.urlTooLong
            : t.storeErrors.invalidUrl
        );
        setShake(true);
        return;
      }

      setValidationError(null);
      clearError();
      abortControllerRef.current?.abort();
      controller = new AbortController();
      abortControllerRef.current = controller;

      const created = await addLink(
        {
          url: validated.url,
          ...(titleToSave ? { title: titleToSave } : {}),
          folder_id: targetFolderId,
          tags: ['saved-tab'],
          status: defaultStatus,
        },
        { signal: controller.signal }
      );

      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (controller.signal.aborted || !isOpenRef.current) {
        return;
      }

      if (created) {
        setUrl('');
        handleClose();
      } else {
        setShake(true);
      }
    } finally {
      if (controller && abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (mountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveUrl(url);
  };

  const handleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const rawText = e.clipboardData.getData('text/plain');
    const rawHtml = e.clipboardData.getData('text/html');
    if (!rawText && !rawHtml) return;

    const urlTokenCount = rawText.match(/https?:\/\//gi)?.length ?? 0;
    const htmlAnchorCount = rawHtml
      ? rawHtml.match(/<a\b[^>]*href=/gi)?.length ?? 0
      : 0;
    const needsFullParse =
      rawText.length > 512 ||
      /\r?\n/.test(rawText) ||
      urlTokenCount >= 2 ||
      htmlAnchorCount >= 2 ||
      /\s/.test(rawText.trim());

    if (!needsFullParse) {
      const cleaned = cleanTrackingUrl(rawText.trim());
      if (cleaned.changed) {
        e.preventDefault();
        setUrl(cleaned.url.slice(0, 2048));
        if (validationError) setValidationError(null);
        if (errorMessage) clearError();
      }
      return;
    }

    e.preventDefault();
    void (async () => {
      const { parseTabGroupFromTextOrHtml } = await import(
        '@/lib/tab-group-drop'
      );
      if (!isOpenRef.current) return;
      const parsed = parseTabGroupFromTextOrHtml(rawText, rawHtml || undefined);
      if (parsed.tabs.length >= 2 && onHandoffToImportModal) {
        setUrl('');
        onHandoffToImportModal({
          initialText: rawText,
          initialHtml: rawHtml || undefined,
          defaultFolderId:
            targetFolderId && targetFolderId !== '__ungrouped__'
              ? targetFolderId
              : null,
        });
        return;
      }
      if (parsed.tabs.length === 1) {
        setUrl(parsed.tabs[0].url.slice(0, 2048));
        if (validationError) setValidationError(null);
        if (errorMessage) clearError();
        return;
      }
      setUrl(rawText.slice(0, 2048));
    })();
  };

  const handleDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    // Snapshot DataTransfer synchronously before awaiting the dynamic import (browsers clear it after the event turn).
    const dataTransferSnapshot = snapshotDataTransfer(e.dataTransfer);
    const { parseTabGroupFromDataTransferAsync } = await import(
      '@/lib/tab-group-drop'
    );
    if (!isOpenRef.current) return;
    const dropped =
      await parseTabGroupFromDataTransferAsync(dataTransferSnapshot);
    if (!isOpenRef.current) return;
    if (dropped.tabs.length >= 2 && onHandoffToImportModal) {
      setUrl('');
      onHandoffToImportModal({
        initialText: dropped.tabs.map((tab) => tab.url).join('\n'),
        defaultFolderId:
          targetFolderId && targetFolderId !== '__ungrouped__'
            ? targetFolderId
            : null,
      });
      return;
    }
    const droppedTab = dropped.tabs[0];
    if (!droppedTab?.url) {
      setValidationError(t.addModal.errInvalidDrop);
      setShake(true);
      return;
    }
    setUrl(droppedTab.url);
    await saveUrl(droppedTab.url, droppedTab.title);
  };

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'add-link-modal-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-state={dataState}
      onClick={(e) => {
        if (!isClosing && e.target === e.currentTarget) handleClose();
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-md rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id="add-link-modal-title"
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <Link2
              className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.addModal.title}</span>
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.addModal.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDragOver) setIsDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setIsDragOver(false);
            }
          }}
          onDrop={handleDrop}
          className="p-5 space-y-3.5"
        >
          <div
            onAnimationEnd={(e) => {
              if (e.animationName === 'tf-shake') setShake(false);
            }}
            className={`space-y-2 ${shake ? 'tf-shake' : ''}`}
          >
            <label
              htmlFor="save-link-url"
              className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
            >
              {t.addModal.urlInputLabel}
            </label>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <input
                ref={inputRef}
                id="save-link-url"
                type="text"
                maxLength={2048}
                value={url}
                onPaste={handleInputPaste}
                onChange={(e) => {
                  setUrl(e.target.value.slice(0, 2048));
                  if (validationError) setValidationError(null);
                  if (errorMessage) clearError();
                }}
                placeholder={t.addModal.urlPlaceholder}
                className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150"
              />
              <button
                type="submit"
                disabled={isSaving}
                aria-busy={isSaving}
                className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 tf-text-sm font-semibold text-[var(--tf-canvas)] bg-[var(--tf-text)] hover:opacity-90 rounded-[var(--tf-radius-md)] transition-opacity duration-150 tf-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <IconSwap
                  active={isSaving}
                  idle={<Plus className="w-4 h-4" />}
                  busy={
                    <Loader2
                      className={`w-4 h-4${isSaving ? ' animate-spin' : ''}`}
                    />
                  }
                />
                <span>{isSaving ? t.addModal.saving : t.addModal.save}</span>
              </button>
            </div>
          </div>

          <p
            className={`px-3 py-2 rounded-[var(--tf-radius-md)] border tf-text-sm flex items-center gap-2 select-none transition-colors duration-150 ${
              isDragOver
                ? 'border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)] font-medium'
                : 'border-transparent bg-[var(--tf-surface)] text-[var(--tf-text-secondary)]'
            }`}
          >
            <Upload
              className={`w-4 h-4 shrink-0 ${
                isDragOver
                  ? 'text-[var(--tf-accent)]'
                  : 'text-[var(--tf-text-muted)]'
              }`}
              aria-hidden="true"
            />
            <span>
              {isDragOver ? t.addModal.dropActiveHint : t.addModal.dropIdleHint}
            </span>
          </p>

          {(validationError || errorMessage) && (
            <p
              role="alert"
              className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex items-start gap-2"
            >
              <AlertCircle
                className="w-4 h-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{validationError || errorMessage}</span>
            </p>
          )}
        </form>
      </div>
    </div>
  );
}

