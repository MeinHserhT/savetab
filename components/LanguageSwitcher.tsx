'use client';

import React, { useEffect } from 'react';
import { useLanguageStore } from '@/store/useLanguageStore';

export function LanguageSwitcher() {
  const { lang, t, setLanguage, initLanguage } = useLanguageStore();

  useEffect(() => {
    initLanguage();
  }, [initLanguage]);

  return (
    <div
      role="group"
      aria-label={t.header.languageSelectorAria}
      className="relative inline-grid grid-cols-2 items-center p-0.5 rounded-lg border border-[var(--tf-border)] bg-[var(--tf-surface)]"
    >
      <span
        aria-hidden="true"
        className="lang-indicator pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-md border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] shadow-xs transition-transform duration-200 ease-out"
      />

      <button
        type="button"
        onClick={() => setLanguage('vi')}
        aria-pressed={lang === 'vi'}
        title={t.header.langViTitle}
        className={`relative z-[1] inline-flex items-center justify-center px-2 py-1 rounded-md text-xs font-semibold border border-transparent tf-press whitespace-nowrap shrink-0 ${
          lang === 'vi'
            ? 'text-[var(--tf-text)]'
            : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
        }`}
      >
        <span>{t.header.langViLabel}</span>
      </button>

      <button
        type="button"
        onClick={() => setLanguage('en')}
        aria-pressed={lang === 'en'}
        title={t.header.langEnTitle}
        className={`relative z-[1] inline-flex items-center justify-center px-2 py-1 rounded-md text-xs font-semibold border border-transparent tf-press whitespace-nowrap shrink-0 ${
          lang === 'en'
            ? 'text-[var(--tf-text)]'
            : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
        }`}
      >
        <span>{t.header.langEnLabel}</span>
      </button>
    </div>
  );
}
