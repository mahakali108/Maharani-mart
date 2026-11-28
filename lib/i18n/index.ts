import { enDictionary } from './dictionaries/en';
import { hiDictionary } from './dictionaries/hi';
import {
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  type AppDictionary,
  type AppLocale,
} from './types';

export { LOCALE_COOKIE_NAME, LOCALE_STORAGE_KEY, normalizeLocale };
export type { AppDictionary, AppLocale };

export function getDictionary(locale: AppLocale): AppDictionary {
  return locale === 'hi' ? hiDictionary : enDictionary;
}
