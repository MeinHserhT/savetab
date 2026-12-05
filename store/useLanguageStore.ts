'use client';

import { create } from 'zustand';
import { getTranslations, LanguageCode, TRANSLATIONS, Translations } from '@/lib/i18n';

const STORAGE_LANG_KEY = 'tabflow_language';

function applyLangToDocument(lang: LanguageCode) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.title = getTranslations(lang).meta.title;
}

interface LanguageState {
  lang: LanguageCode;
  t: Translations;
  initLanguage: () => void;
  setLanguage: (lang: LanguageCode) => void;
}

function readStoredLanguage(): LanguageCode {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_LANG_KEY);
      if (saved === 'en' || saved === 'vi') {
        return saved;
      }
    } catch {
      // Storage blocked (privacy mode / webview): fall back to pre-paint document lang.
    }
  }
  if (typeof document !== 'undefined') {
    const domLang = document.documentElement.lang;
    if (domLang === 'en' || domLang === 'vi') {
      return domLang;
    }
  }
  return 'vi';
}

export const useLanguageStore = create<LanguageState>((set, get) => ({
  // Keep SSR-safe initial value; initLanguage() syncs from storage/pre-paint DOM after hydration.
  lang: 'vi',
  t: TRANSLATIONS.vi,

  initLanguage: () => {
    if (typeof window === 'undefined') return;
    const validLang = readStoredLanguage();
    applyLangToDocument(validLang);
    if (get().lang !== validLang) {
      set({
        lang: validLang,
        t: TRANSLATIONS[validLang],
      });
    }
  },

  setLanguage: (lang) => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_LANG_KEY, lang);
      } catch {
        // Storage full or blocked: still switch language live for this session.
      }
    }
    applyLangToDocument(lang);
    set({
      lang,
      t: TRANSLATIONS[lang],
    });
  },
}));
