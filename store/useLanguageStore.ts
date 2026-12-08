'use client';

import { create } from 'zustand';
import {
  getTranslations,
  LanguageCode,
  loadTranslations,
  Translations,
  VI_TRANSLATIONS,
} from '@/lib/i18n';

const STORAGE_LANG_KEY = 'tabflow_language';

let languageRequestToken = 0;

function applyLangToDocument(lang: LanguageCode, translations: Translations) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.title = translations.meta.title;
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

export const useLanguageStore = create<LanguageState>((set, get) => {
  const applyLanguage = (targetLang: LanguageCode) => {
    const requestToken = ++languageRequestToken;

    if (targetLang === 'vi') {
      applyLangToDocument('vi', VI_TRANSLATIONS);
      if (get().lang !== 'vi' || get().t !== VI_TRANSLATIONS) {
        set({
          lang: 'vi',
          t: VI_TRANSLATIONS,
        });
      }
      return;
    }

    const cachedEn = getTranslations('en');
    if (cachedEn !== VI_TRANSLATIONS) {
      applyLangToDocument('en', cachedEn);
      if (get().lang !== 'en' || get().t !== cachedEn) {
        set({
          lang: 'en',
          t: cachedEn,
        });
      }
      return;
    }

    if (typeof document !== 'undefined') {
      document.documentElement.lang = 'en';
    }
    if (get().lang !== 'en') {
      set({ lang: 'en' });
    }

    void loadTranslations('en').then((translations) => {
      if (requestToken !== languageRequestToken) {
        return;
      }
      applyLangToDocument('en', translations);
      set({
        lang: 'en',
        t: translations,
      });
    });
  };

  return {
    // Keep SSR-safe initial value; initLanguage() syncs from storage/pre-paint DOM after hydration.
    lang: 'vi',
    t: VI_TRANSLATIONS,

    initLanguage: () => {
      if (typeof window === 'undefined') return;
      const validLang = readStoredLanguage();
      applyLanguage(validLang);
    },

    setLanguage: (lang) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(STORAGE_LANG_KEY, lang);
        } catch {
          // Storage full or blocked: still switch language live for this session.
        }
      }
      applyLanguage(lang);
    },
  };
});
