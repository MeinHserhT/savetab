'use client';

import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ClipboardPaste,
  Loader2,
  Plus,
  X,
} from 'lucide-react';
import { Folder } from '@/lib/types';
import { useLanguageStore } from '@/store/useLanguageStore';
import { IconSwap } from '@/components/IconSwap';
import type { ImportModalPrefill } from '@/components/ChromeTabGroupModal';

interface EmptyLaneStateProps {
  group: Folder;
  isDragOver?: boolean;
  onAddViaModal: (folderId: string) => void;
  onQuickSaveUrl: (url: string, folderId: string) => Promise<boolean>;
  onOpenImportModal?: (prefill?: ImportModalPrefill) => void;
}

export function EmptyLaneState({
  group,
  isDragOver = false,
  onAddViaModal,
  onQuickSaveUrl,
  onOpenImportModal,
}: EmptyLaneStateProps) {
  const [showInlineInput, setShowInlineInput] = useState(false);
  const [inlineUrl, setInlineUrl] = useState('');
  const [savingSource, setSavingSource] = useState<'paste' | 'inline' | null>(
    null
  );
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const pasteInFlightRef = useRef(false);
  const isSaving = savingSource !== null;

  const { t } = useLanguageStore();
  const quickInputId = `empty-lane-url-${group.id}`;
  const targetFolderId = group.id === '__ungrouped__' ? null : group.id;

  const handleClipboardPaste = async () => {
    if (pasteInFlightRef.current || isSaving) return;
    pasteInFlightRef.current = true;
    setFeedbackError(null);
    setSavingSource('paste');
    try {
      const { parseTabGroupFromTextOrHtml, readClipboardTextAndHtml } =
        await import('@/lib/tab-group-drop');
      const clip = await readClipboardTextAndHtml();
      const trimmed = clip?.text?.trim() ?? '';
      const parsed =
        trimmed || clip?.html
          ? parseTabGroupFromTextOrHtml(trimmed, clip?.html)
          : null;
      const parsedTabs = parsed?.tabs ?? [];
      if (parsedTabs.length >= 2 && onOpenImportModal) {
        onOpenImportModal({
          initialText: trimmed,
          initialHtml: clip?.html,
          defaultFolderId: targetFolderId,
        });
        return;
      }
      const firstValidUrl = parsedTabs[0]?.url;
      if (firstValidUrl && parsedTabs.length === 1) {
        const ok = await onQuickSaveUrl(firstValidUrl, group.id);
        if (ok) return;
        setInlineUrl(firstValidUrl);
      } else if (firstValidUrl) {
        setInlineUrl(firstValidUrl);
      } else if (trimmed) {
        setInlineUrl(trimmed);
      }
    } catch {
      // Clipboard permission blocked; fall back to manual URL input.
    } finally {
      pasteInFlightRef.current = false;
      setSavingSource(null);
    }
    setShowInlineInput(true);
  };

  const handleInlinePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const rawText = e.clipboardData.getData('text/plain');
    const rawHtml = e.clipboardData.getData('text/html');
    if (!rawText && !rawHtml) return;
    const urlCount = rawText.match(/https?:\/\//gi)?.length ?? 0;
    const htmlCount = rawHtml
      ? rawHtml.match(/<a\b[^>]*href=/gi)?.length ?? 0
      : 0;
    if (
      rawText.length <= 512 &&
      !/\r?\n/.test(rawText) &&
      urlCount < 2 &&
      htmlCount < 2
    ) {
      return;
    }
    e.preventDefault();
    void (async () => {
      try {
        const { parseTabGroupFromTextOrHtml } = await import(
          '@/lib/tab-group-drop'
        );
        const parsed = parseTabGroupFromTextOrHtml(
          rawText,
          rawHtml || undefined
        );
        if (parsed.tabs.length >= 2 && onOpenImportModal) {
          setInlineUrl('');
          setShowInlineInput(false);
          onOpenImportModal({
            initialText: rawText,
            initialHtml: rawHtml || undefined,
            defaultFolderId: targetFolderId,
          });
          return;
        }
        if (parsed.tabs.length === 1) {
          setInlineUrl(parsed.tabs[0].url);
          if (feedbackError) setFeedbackError(null);
          return;
        }
        setInlineUrl(rawText);
      } catch {
        setInlineUrl(rawText);
      }
    })();
  };

  const handleInlineSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    const candidate = inlineUrl.trim();
    if (!candidate) {
      setFeedbackError(t.emptyLane.errEmptyUrl);
      setShake(true);
      return;
    }
    setFeedbackError(null);
    setSavingSource('inline');
    let ok = false;
    try {
      const { parseTabGroupFromTextOrHtml } = await import(
        '@/lib/tab-group-drop'
      );
      const parsed = parseTabGroupFromTextOrHtml(candidate);
      if (parsed.tabs.length >= 2 && onOpenImportModal) {
        setInlineUrl('');
        setShowInlineInput(false);
        onOpenImportModal({
          initialText: candidate,
          defaultFolderId: targetFolderId,
        });
        return;
      }
      const extractedUrl = parsed.tabs[0]?.url;
      const urlToSave = extractedUrl || candidate;
      ok = await onQuickSaveUrl(urlToSave, group.id);
    } catch {
      ok = false;
    } finally {
      setSavingSource(null);
    }
    if (ok) {
      setInlineUrl('');
      setShowInlineInput(false);
    } else {
      setFeedbackError(t.emptyLane.errSaveFailed);
      setShake(true);
    }
  };

  return (
    <div
      data-testid={`empty-lane-${group.id}`}
      className={`rounded-[var(--tf-radius-md)] border transition-colors duration-150 px-2.5 py-4 space-y-3 ${
        isDragOver
          ? 'border-dashed border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
          : 'border-transparent bg-transparent'
      }`}
    >
      <div className="min-w-0 space-y-1">
        <p className="tf-text-body font-medium text-[var(--tf-text)] truncate">
          {t.emptyLane.noLinksIn(group.name)}
        </p>
        <p className="tf-text-sm text-[var(--tf-text-muted)]">
          {t.emptyLane.subtext}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isSaving}
          aria-busy={savingSource === 'paste'}
          onClick={handleClipboardPaste}
          aria-label={
            savingSource === 'paste'
              ? t.emptyLane.saving
              : t.emptyLane.pasteUrlAria(group.name)
          }
          className="flex-1 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 md:py-1.5 touch:py-2 tf-text-sm font-medium text-[var(--tf-text)] tf-lane-card border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] rounded-[var(--tf-radius-md)] transition-colors duration-150 tf-press whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <IconSwap
            active={savingSource === 'paste'}
            className="w-3.5 h-3.5 shrink-0"
            idle={
              <ClipboardPaste className="w-3.5 h-3.5 text-[var(--tf-text-muted)]" />
            }
            busy={
              <Loader2
                className={
                  savingSource === 'paste'
                    ? 'w-3.5 h-3.5 animate-spin'
                    : 'w-3.5 h-3.5'
                }
              />
            }
          />
          <span>
            {savingSource === 'paste'
              ? t.emptyLane.saving
              : t.emptyLane.pasteUrl}
          </span>
        </button>

        <button
          type="button"
          disabled={isSaving}
          onClick={() => onAddViaModal(group.id)}
          aria-label={t.emptyLane.addLinkAria(group.name)}
          className={`flex-1 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 md:py-1.5 touch:py-2 tf-text-sm rounded-[var(--tf-radius-md)] tf-press whitespace-nowrap shrink-0 disabled:opacity-50 ${
            showInlineInput
              ? 'font-medium bg-[var(--tf-elevated)] border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] transition-colors duration-150'
              : 'font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 transition-opacity duration-150'
          }`}
        >
          <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.emptyLane.addLink}</span>
        </button>
      </div>

      {showInlineInput && (
        <form
          onSubmit={handleInlineSubmit}
          className="pt-3 border-t border-[var(--tf-border)] space-y-2"
        >
          <label
            htmlFor={quickInputId}
            className="block tf-text-sm font-medium text-[var(--tf-text-secondary)] truncate"
          >
            {t.emptyLane.quickInputAria(group.name)}
          </label>
          <div
            onAnimationEnd={(e) => {
              if (e.animationName === 'tf-shake') setShake(false);
            }}
            className={`flex items-center gap-1.5 ${shake ? 'tf-shake' : ''}`}
          >
            <input
              id={quickInputId}
              type="text"
              value={inlineUrl}
              onPaste={handleInlinePaste}
              onChange={(e) => {
                setInlineUrl(e.target.value);
                if (feedbackError) setFeedbackError(null);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setShowInlineInput(false);
                  setFeedbackError(null);
                }
              }}
              placeholder={t.emptyLane.quickInputPlaceholder}
              autoFocus
              className="flex-1 min-w-0 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors duration-150"
            />
            <button
              type="submit"
              disabled={isSaving}
              aria-busy={savingSource === 'inline'}
              aria-label={
                savingSource === 'inline'
                  ? t.emptyLane.saving
                  : t.emptyLane.saveQuickAria(group.name)
              }
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-1.5 tf-text-sm font-semibold bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] rounded-[var(--tf-radius-md)] transition-opacity duration-150 tf-press whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <IconSwap
                active={savingSource === 'inline'}
                className="w-3.5 h-3.5 shrink-0"
                idle={<Check className="w-3.5 h-3.5" />}
                busy={
                  <Loader2
                    className={
                      savingSource === 'inline'
                        ? 'w-3.5 h-3.5 animate-spin'
                        : 'w-3.5 h-3.5'
                    }
                  />
                }
              />
              <span>
                {savingSource === 'inline'
                  ? t.emptyLane.saving
                  : t.emptyLane.save}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowInlineInput(false);
                setFeedbackError(null);
              }}
              aria-label={t.emptyLane.cancelQuickAria}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 inline-flex items-center justify-center text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-md)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </form>
      )}

      {feedbackError && (
        <p
          role="alert"
          className="tf-text-sm text-[var(--tf-danger)] flex items-start gap-1.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{feedbackError}</span>
        </p>
      )}
    </div>
  );
}

