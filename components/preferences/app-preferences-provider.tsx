'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  getDictionary,
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  type AppDictionary,
  type AppLocale,
} from '@/lib/i18n';
import {
  applyThemeModeToDocument,
  THEME_COOKIE_NAME,
  THEME_STORAGE_KEY,
  type ThemeMode,
} from '@/lib/preferences/theme';
import { cn } from '@/lib/utils/cn';
import { Globe, Monitor, Moon, Sun } from 'lucide-react';

interface AppPreferencesContextValue {
  locale: AppLocale;
  t: AppDictionary;
  themeMode: ThemeMode;
  setLocale: (next: AppLocale) => void;
  setThemeMode: (next: ThemeMode) => void;
}

const DEFAULT_CONTEXT: AppPreferencesContextValue = {
  locale: 'en',
  t: getDictionary('en'),
  themeMode: 'system',
  setLocale: () => {},
  setThemeMode: () => {},
};

const AppPreferencesContext = createContext<AppPreferencesContextValue>(DEFAULT_CONTEXT);

function writePreferenceCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
}

export function AppPreferencesProvider({
  initialLocale = 'en',
  initialThemeMode = 'system',
  children,
}: {
  initialLocale?: AppLocale;
  initialThemeMode?: ThemeMode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [locale, setLocaleState] = useState<AppLocale>(initialLocale);
  const [themeMode, setThemeModeState] = useState<ThemeMode>(initialThemeMode);

  // Sync DOM class + system-theme media query listener without calling setState inside useEffect.
  useEffect(() => {
    applyThemeModeToDocument(themeMode);
    if (themeMode !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemeModeToDocument('system');
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [themeMode]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const setLocale = useCallback(
    (next: AppLocale) => {
      setLocaleState(next);
      writePreferenceCookie(LOCALE_COOKIE_NAME, next);
      try {
        localStorage.setItem(LOCALE_STORAGE_KEY, next);
      } catch {}
      if (typeof document !== 'undefined') {
        document.documentElement.lang = next;
      }
      router.refresh();
    },
    [router],
  );

  const setThemeMode = useCallback((next: ThemeMode) => {
    setThemeModeState(next);
    writePreferenceCookie(THEME_COOKIE_NAME, next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
    applyThemeModeToDocument(next);
  }, []);

  const value = useMemo<AppPreferencesContextValue>(
    () => ({
      locale,
      t: getDictionary(locale),
      themeMode,
      setLocale,
      setThemeMode,
    }),
    [locale, themeMode, setLocale, setThemeMode],
  );

  return (
    <AppPreferencesContext.Provider value={value}>
      {children}
    </AppPreferencesContext.Provider>
  );
}

export function useAppPreferences(): AppPreferencesContextValue {
  return useContext(AppPreferencesContext);
}

/** Segmented English / हिन्दी language switcher (44px accessible touch targets). */
export function LanguageSelector({ className }: { className?: string }) {
  const { locale, setLocale, t } = useAppPreferences();
  return (
    <div
      role="group"
      aria-label={t.preferences.languageLabel}
      className={cn(
        'inline-flex rounded-xl border border-slate-300 bg-ivory-50 p-1',
        className,
      )}
    >
      {(['en', 'hi'] as const).map((code) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            onClick={() => setLocale(code)}
            aria-pressed={active}
            className={cn(
              'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition',
              active
                ? 'bg-primary-600 text-white shadow-sm'
                : 'text-slate-700 hover:text-primary-600',
            )}
          >
            <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{code === 'en' ? 'English' : 'हिन्दी'}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Segmented Light / Dark / System Default theme selector (44px accessible touch targets). */
export function ThemeModeSelector({ className }: { className?: string }) {
  const { themeMode, setThemeMode, t } = useAppPreferences();
  const options: Array<{ mode: ThemeMode; label: string; icon: typeof Sun }> = [
    { mode: 'light', label: t.preferences.themeLight, icon: Sun },
    { mode: 'dark', label: t.preferences.themeDark, icon: Moon },
    { mode: 'system', label: t.preferences.themeSystem, icon: Monitor },
  ];

  return (
    <div
      role="group"
      aria-label={t.preferences.themeLabel}
      className={cn(
        'inline-flex flex-wrap rounded-xl border border-slate-300 bg-ivory-50 p-1 gap-1',
        className,
      )}
    >
      {options.map(({ mode, label, icon: Icon }) => {
        const active = themeMode === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => setThemeMode(mode)}
            aria-pressed={active}
            className={cn(
              'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition',
              active
                ? 'bg-primary-600 text-white shadow-sm'
                : 'text-slate-700 hover:text-primary-600',
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Compact quick toggles for top headers (Auth, Retailer Shell, Admin Topbar). */
export function CompactHeaderPreferences({ className }: { className?: string }) {
  const { locale, setLocale, themeMode, setThemeMode, t } = useAppPreferences();
  const nextTheme: ThemeMode =
    themeMode === 'light' ? 'dark' : themeMode === 'dark' ? 'system' : 'light';
  const ThemeIcon = themeMode === 'dark' ? Moon : themeMode === 'light' ? Sun : Monitor;

  return (
    <div className={cn('inline-flex items-center gap-1', className)}>
      <button
        type="button"
        onClick={() => setLocale(locale === 'en' ? 'hi' : 'en')}
        aria-label={`${t.preferences.languageLabel}: ${locale === 'en' ? 'Switch to Hindi' : 'Switch to English'}`}
        className="inline-flex h-11 items-center justify-center gap-1 rounded-xl border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-lavender-50 hover:text-primary-600"
      >
        <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{locale === 'en' ? 'हिन्दी' : 'EN'}</span>
      </button>
      <button
        type="button"
        onClick={() => setThemeMode(nextTheme)}
        aria-label={`${t.preferences.themeLabel}: ${themeMode}`}
        title={`${t.preferences.themeLabel}: ${themeMode}`}
        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 text-slate-700 transition hover:bg-lavender-50 hover:text-primary-600"
      >
        <ThemeIcon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
