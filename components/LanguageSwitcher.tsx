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
      className="tf-segmented grid-cols-2 shrink-0"
    >
      <span
        aria-hidden="true"
        className="tf-segmented-thumb ui-ease lang-indicator w-[calc(50%-2px)]"
      />

      <button
        type="button"
        onClick={() => setLanguage('vi')}
        aria-pressed={lang === 'vi'}
        title={t.header.langViTitle}
        className={`tf-segmented-item min-w-[44px] min-h-[44px] md:min-w-[36px] md:min-h-0 md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 px-2 tf-press ${
          lang === 'vi'
            ? 'font-semibold text-[var(--tf-text)]'
            : 'font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
        }`}
      >
        <span>{t.header.langViLabel}</span>
      </button>

      <button
        type="button"
        onClick={() => setLanguage('en')}
        aria-pressed={lang === 'en'}
        title={t.header.langEnTitle}
        className={`tf-segmented-item min-w-[44px] min-h-[44px] md:min-w-[36px] md:min-h-0 md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 px-2 tf-press ${
          lang === 'en'
            ? 'font-semibold text-[var(--tf-text)]'
            : 'font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
        }`}
      >
        <span>{t.header.langEnLabel}</span>
      </button>
    </div>
  );
}
