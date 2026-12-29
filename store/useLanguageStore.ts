'use client';

import { create } from 'zustand';
import {
  getTranslations,
  LanguageCode,
  loadTranslationsResult,
  Translations,
  VI_TRANSLATIONS,
} from '../lib/i18n';

const STORAGE_LANG_KEY = 'tabflow_language';

let languageRequestToken = 0;

function applyLangToDocument(lang: LanguageCode, translations: Translations) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  if (typeof window === 'undefined' || window.location.pathname === '/') {
    document.title = translations.meta.title;
  }
}

function persistLanguage(lang: LanguageCode) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_LANG_KEY, lang);
  } catch {
    // Storage full or blocked: still switch language live for this session.
  }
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
  const applyLanguage = (
    targetLang: LanguageCode,
    options?: { persist?: boolean }
  ) => {
    const requestToken = ++languageRequestToken;

    if (targetLang === 'vi') {
      if (options?.persist) {
        persistLanguage('vi');
      }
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
      if (options?.persist) {
        persistLanguage('en');
      }
      applyLangToDocument('en', cachedEn);
      if (get().lang !== 'en' || get().t !== cachedEn) {
        set({
          lang: 'en',
          t: cachedEn,
        });
      }
      return;
    }

    void loadTranslationsResult('en').then((result) => {
      if (requestToken !== languageRequestToken) {
        return;
      }
      if (!result.ok) {
        // Keep document lang and store aligned with rendered Vietnamese copy when EN chunk fails to load.
        applyLangToDocument('vi', VI_TRANSLATIONS);
        if (get().lang !== 'vi' || get().t !== VI_TRANSLATIONS) {
          set({
            lang: 'vi',
            t: VI_TRANSLATIONS,
          });
        }
        return;
      }
      if (options?.persist) {
        persistLanguage('en');
      }
      applyLangToDocument('en', result.translations);
      set({
        lang: 'en',
        t: result.translations,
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
      applyLanguage(lang, { persist: true });
    },
  };
});
