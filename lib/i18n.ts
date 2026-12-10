import type { LanguageCode, Translations } from './i18n-types';
import { VI_TRANSLATIONS } from './i18n-vi';

export type { LanguageCode, Translations } from './i18n-types';
export { VI_TRANSLATIONS } from './i18n-vi';

export interface LoadTranslationsResult {
  ok: boolean;
  lang: LanguageCode;
  translations: Translations;
}

let enTranslations: Translations | null = null;
let enTranslationsPromise: Promise<LoadTranslationsResult> | null = null;

export function getTranslations(lang: LanguageCode = 'vi'): Translations {
  if (lang === 'en') {
    return enTranslations ?? VI_TRANSLATIONS;
  }
  return VI_TRANSLATIONS;
}

export async function loadTranslationsResult(
  lang: LanguageCode = 'vi'
): Promise<LoadTranslationsResult> {
  if (lang !== 'en') {
    return { ok: true, lang: 'vi', translations: VI_TRANSLATIONS };
  }
  if (enTranslations) {
    return { ok: true, lang: 'en', translations: enTranslations };
  }
  if (!enTranslationsPromise) {
    enTranslationsPromise = import('./i18n-en')
      .then((mod): LoadTranslationsResult => {
        enTranslations = mod.EN_TRANSLATIONS;
        enTranslationsPromise = null;
        return { ok: true, lang: 'en', translations: enTranslations };
      })
      .catch((err): LoadTranslationsResult => {
        enTranslationsPromise = null;
        console.error('Failed to load English translations:', err);
        return { ok: false, lang: 'vi', translations: VI_TRANSLATIONS };
      });
  }
  return enTranslationsPromise;
}

export async function loadTranslations(
  lang: LanguageCode = 'vi'
): Promise<Translations> {
  const result = await loadTranslationsResult(lang);
  return result.translations;
}
