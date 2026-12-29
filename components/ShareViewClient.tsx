'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
} from 'lucide-react';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useThemeStore } from '@/store/useThemeStore';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { TabFlowLogo } from '@/components/TabFlowLogo';
import { TabFlowWordmark } from '@/components/TabFlowWordmark';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import {
  decodeSharePayload,
  SHARE_IMPORT_STORAGE_KEY,
  ShareGroupPayload,
} from '@/lib/share-codec';
import {
  copyTextToClipboard,
  escapeMarkdownLinkText,
  escapeMarkdownLinkUrl,
  getFaviconCandidates,
} from '@/lib/tab-ui-helpers';
import { TabGroupColor } from '@/lib/types';

function extractHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

function formatSharePayloadAsMarkdown(payload: ShareGroupPayload): string {
  const lines: string[] = [`# ${payload.n}`, ''];
  for (const entry of payload.t) {
    const [rawTitle, url, tags] = entry;
    const fallbackHost = extractHostname(url);
    const title = escapeMarkdownLinkText(rawTitle || fallbackHost) || fallbackHost;
    const escapedUrl = escapeMarkdownLinkUrl(url);
    const tagSuffix =
      Array.isArray(tags) && tags.length > 0
        ? ` ${tags.map((tag) => `\`#${tag}\``).join(' ')}`
        : '';
    lines.push(`- [${title}](${escapedUrl})${tagSuffix}`);
  }
  return `${lines.join('\n')}\n`;
}

export function ShareViewClient() {
  const router = useRouter();
  const t = useLanguageStore((s) => s.t);
  const initLanguage = useLanguageStore((s) => s.initLanguage);
  const mode = useThemeStore((s) => s.mode);
  const initTheme = useThemeStore((s) => s.initTheme);

  const [status, setStatus] = useState<'loading' | 'ready' | 'invalid'>('loading');
  const [payload, setPayload] = useState<ShareGroupPayload | null>(null);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [importing, setImporting] = useState(false);
  const [faviconStages, setFaviconStages] = useState<Record<number, number>>({});
  const decodeSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      decodeSeqRef.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    initTheme();
    initLanguage();
  }, [initTheme, initLanguage]);

  const decodeFromWindowHash = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const seq = ++decodeSeqRef.current;
    const rawHash = window.location.hash || '';
    if (!rawHash || rawHash === '#') {
      setPayload(null);
      setStatus('invalid');
      return;
    }
    setStatus('loading');
    const decoded = await decodeSharePayload(rawHash);
    if (!isMountedRef.current || decodeSeqRef.current !== seq) {
      return;
    }
    if (!decoded) {
      setPayload(null);
      setStatus('invalid');
      return;
    }
    setPayload(decoded);
    setStatus('ready');
    setFaviconStages({});
  }, []);

  useEffect(() => {
    void decodeFromWindowHash();
    const handleHashChange = () => {
      void decodeFromWindowHash();
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [decodeFromWindowHash]);

  useEffect(() => {
    if (payload) {
      document.title = `${payload.n} · TabFlow`;
    } else {
      document.title = t.share.pageTitle;
    }
  }, [payload, t.share.pageTitle]);

  const groupStyles = useMemo(() => getTabGroupStyles(mode), [mode]);
  const colorKey: TabGroupColor = payload?.c ?? 'blue';
  const groupStyle = groupStyles[colorKey] ?? groupStyles.blue;

  const handleOpenAll = () => {
    if (!payload || payload.t.length === 0) return;
    if (
      payload.t.length > 10 &&
      typeof window !== 'undefined' &&
      !window.confirm(t.share.confirmOpenAll(payload.t.length))
    ) {
      return;
    }
    for (const entry of payload.t) {
      window.open(entry[1], '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopyMarkdown = async () => {
    if (!payload) return;
    const md = formatSharePayloadAsMarkdown(payload);
    const copied = await copyTextToClipboard(md);
    if (!copied || !isMountedRef.current) return;
    setCopiedMarkdown(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      if (isMountedRef.current) {
        setCopiedMarkdown(false);
      }
    }, 2200);
  };

  const handleImportToTabFlow = () => {
    if (!payload || importing) return;
    setImporting(true);
    try {
      window.sessionStorage.setItem(
        SHARE_IMPORT_STORAGE_KEY,
        JSON.stringify(payload)
      );
    } catch {
      // If sessionStorage is blocked, still navigate cleanly.
    }
    router.push('/');
  };

  return (
    <div className="min-h-dvh w-full bg-[var(--tf-canvas)] text-[var(--tf-text)] flex flex-col">
      <header className="sticky top-0 z-20 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t.share.backToAppBtn}</span>
          </Link>

          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-3xl px-4 sm:px-6 py-6 sm:py-8">
        {status === 'loading' && (
          <div className="space-y-3 animate-pulse">
            <div className="h-8 w-56 rounded-[var(--tf-radius-md)] bg-[var(--tf-surface)]" />
            <div className="h-16 rounded-[var(--tf-radius-md)] bg-[var(--tf-surface)]" />
            <div className="h-16 rounded-[var(--tf-radius-md)] bg-[var(--tf-surface)]" />
          </div>
        )}

        {status === 'invalid' && (
          <div
            data-testid="share-invalid-state"
            className="rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-card)] p-6 sm:p-8 text-center space-y-4"
          >
            <span className="mx-auto w-12 h-12 rounded-full bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] inline-flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </span>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h1 className="tf-heading font-semibold text-[var(--tf-text)]">
                {t.share.invalidTitle}
              </h1>
              <p className="tf-text-body text-[var(--tf-text-secondary)]">
                {t.share.invalidDesc}
              </p>
            </div>
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] tf-text-sm font-semibold hover:opacity-95 transition-opacity tf-press"
            >
              <span>{t.share.backToAppBtn}</span>
            </Link>
          </div>
        )}

        {status === 'ready' && payload && (
          <div data-testid="share-valid-view" className="space-y-5">
            {/* Group Header Card */}
            <section className="rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-strong)] bg-[var(--tf-card)] overflow-hidden">
              <div
                aria-hidden="true"
                style={{ backgroundColor: groupStyle.hex }}
                className="h-2 w-full"
              />
              <div className="p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`w-3 h-3 rounded-full shrink-0 ${groupStyle.dot}`}
                      />
                      <h1
                        data-testid="share-group-title"
                        className="text-lg sm:text-xl font-bold text-[var(--tf-text)] break-words"
                      >
                        {payload.n}
                      </h1>
                    </div>
                    <p className="tf-text-sm text-[var(--tf-text-muted)]">
                      {t.share.tabCountLabel(payload.t.length)} · {t.share.subtitle}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="share-import-btn"
                    disabled={importing}
                    onClick={handleImportToTabFlow}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] hover:opacity-95 disabled:opacity-60 tf-text-sm font-semibold transition-opacity tf-press"
                  >
                    <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {importing
                        ? t.share.importedNotice
                        : t.share.importToTabFlowBtn}
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="share-open-all-btn"
                    onClick={handleOpenAll}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{t.share.openAllBtn(payload.t.length)}</span>
                  </button>

                  <button
                    type="button"
                    data-testid="share-copy-markdown-btn"
                    onClick={() => void handleCopyMarkdown()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press"
                  >
                    {copiedMarkdown ? (
                      <>
                        <Check
                          className="w-4 h-4 text-[var(--tf-accent-text)] shrink-0"
                          aria-hidden="true"
                        />
                        <span>{t.share.copiedMarkdown}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{t.share.copyMarkdownBtn}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </section>

            {/* Shared Tabs List */}
            <section
              aria-label={payload.n}
              className="rounded-[var(--tf-radius-lg)] border border-[var(--tf-border)] bg-[var(--tf-card)] divide-y divide-[var(--tf-border)] overflow-hidden"
            >
              {payload.t.map((entry, idx) => {
                const [rawTitle, url, tags] = entry;
                const domain = extractHostname(url);
                const displayTitle = rawTitle || domain;
                const candidates = getFaviconCandidates(null, domain, url);
                const stage = faviconStages[idx] ?? 0;
                const faviconUrl = candidates[stage] ?? '';

                return (
                  <a
                    key={`${url}-${idx}`}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`share-tab-item-${idx}`}
                    className="group flex items-start gap-3 px-4 py-3 hover:bg-[var(--tf-card-hover)] transition-colors"
                  >
                    <span className="mt-1 w-4 h-4 flex items-center justify-center shrink-0">
                      {faviconUrl ? (
                        <img
                          src={faviconUrl}
                          alt=""
                          width={16}
                          height={16}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFaviconStages((prev) => ({
                              ...prev,
                              [idx]: (prev[idx] ?? 0) + 1,
                            }))
                          }
                          className="w-4 h-4 rounded-[var(--tf-radius-xs)] object-contain"
                        />
                      ) : (
                        <Globe
                          className="w-4 h-4 text-[var(--tf-text-muted)]"
                          aria-hidden="true"
                        />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="tf-text-body font-medium text-[var(--tf-text)] group-hover:text-[var(--tf-accent-text)] group-hover:underline break-words">
                        {displayTitle}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 tf-card-meta text-[var(--tf-text-muted)]">
                        <span className="truncate max-w-[260px]">{domain}</span>
                        {Array.isArray(tags) &&
                          tags.map((tag) => (
                            <span
                              key={tag}
                              className="px-1.5 py-[1px] rounded-full bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-text-secondary)]"
                            >
                              #{tag}
                            </span>
                          ))}
                      </div>
                    </div>

                    <ExternalLink
                      className="w-4 h-4 mt-1 text-[var(--tf-text-muted)] group-hover:text-[var(--tf-accent-text)] shrink-0"
                      aria-hidden="true"
                    />
                  </a>
                );
              })}
            </section>

            <footer className="flex items-center justify-center gap-1.5 tf-card-meta text-[var(--tf-text-muted)] pt-2">
              <TabFlowLogo variant="mono" className="w-3.5 h-3.5 shrink-0" />
              <TabFlowWordmark variant="mono" size="footer" />
            </footer>
          </div>
        )}
      </main>
    </div>
  );
}
