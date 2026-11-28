import { cookies } from 'next/headers';
import {
  getDictionary,
  LOCALE_COOKIE_NAME,
  normalizeLocale,
  type AppDictionary,
  type AppLocale,
} from './index';
import {
  normalizeThemeMode,
  THEME_COOKIE_NAME,
  type ThemeMode,
} from '@/lib/preferences/theme';

export async function getServerLocale(): Promise<AppLocale> {
  try {
    const store = await cookies();
    return normalizeLocale(store.get(LOCALE_COOKIE_NAME)?.value);
  } catch {
    return 'en';
  }
}

export async function getServerDictionary(): Promise<{
  locale: AppLocale;
  t: AppDictionary;
}> {
  const locale = await getServerLocale();
  return { locale, t: getDictionary(locale) };
}

export async function getServerThemeMode(): Promise<ThemeMode> {
  try {
    const store = await cookies();
    return normalizeThemeMode(store.get(THEME_COOKIE_NAME)?.value);
  } catch {
    return 'system';
  }
}
