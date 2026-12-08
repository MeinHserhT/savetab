import type { LanguageCode, Translations } from './i18n-types';
import { VI_TRANSLATIONS } from './i18n-vi';

export type { LanguageCode, Translations } from './i18n-types';
export { VI_TRANSLATIONS } from './i18n-vi';

let enTranslations: Translations | null = null;
let enTranslationsPromise: Promise<Translations> | null = null;

export function getTranslations(lang: LanguageCode = 'vi'): Translations {
  if (lang === 'en') {
    return enTranslations ?? VI_TRANSLATIONS;
  }
  return VI_TRANSLATIONS;
}

export async function loadTranslations(
  lang: LanguageCode = 'vi'
): Promise<Translations> {
  if (lang !== 'en') {
    return VI_TRANSLATIONS;
  }
  if (enTranslations) {
    return enTranslations;
  }
  if (!enTranslationsPromise) {
    enTranslationsPromise = import('./i18n-en')
      .then((mod) => {
        enTranslations = mod.EN_TRANSLATIONS;
        enTranslationsPromise = null;
        return enTranslations;
      })
      .catch((err) => {
        enTranslationsPromise = null;
        console.error('Failed to load English translations:', err);
        return VI_TRANSLATIONS;
      });
  }
  return enTranslationsPromise;
}
