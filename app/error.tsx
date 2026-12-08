'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import { getTranslations, loadTranslations, type Translations } from '@/lib/i18n';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useThemeStore } from '@/store/useThemeStore';

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  const lang = useLanguageStore((s) => s.lang);
  const storeT = useLanguageStore((s) => s.t);
  const initLanguage = useLanguageStore((s) => s.initLanguage);
  const initTheme = useThemeStore((s) => s.initTheme);
  const [loadedEn, setLoadedEn] = useState<Translations | null>(null);

  useEffect(() => {
    initTheme();
    initLanguage();
  }, [initTheme, initLanguage]);

  useEffect(() => {
    if (lang !== 'en') return;
    let cancelled = false;
    void loadTranslations('en').then((translations) => {
      if (!cancelled) {
        setLoadedEn(translations);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lang]);

  useEffect(() => {
    console.error('TabFlow route error boundary:', error);
  }, [error]);

  const t = lang === 'en' ? (loadedEn ?? getTranslations('en')) : storeT;

  return (
    <main className="min-h-dvh w-full bg-[var(--tf-canvas)] text-[var(--tf-text)] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-[var(--tf-radius-lg)] border border-[var(--tf-border)] bg-[var(--tf-surface)] p-6 sm:p-7 space-y-5">
        <div className="space-y-2.5">
          <h1 className="tf-heading text-[var(--tf-text)] flex items-center gap-2.5">
            <AlertTriangle
              className="w-5 h-5 text-[var(--tf-danger)] shrink-0"
              aria-hidden="true"
            />
            <span>{t.errors.pageErrorTitle}</span>
          </h1>
          <p className="tf-text-body text-[var(--tf-text-secondary)] max-w-[46ch]">
            {t.errors.pageErrorDescription}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] hover:opacity-90 tf-text-sm font-semibold transition-opacity tf-press whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t.errors.retryBtn}</span>
          </button>

          <Link
            href="/"
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium transition-colors tf-press whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t.errors.backToWorkspace}</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
