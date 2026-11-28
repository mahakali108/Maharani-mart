export type ThemeMode = 'light' | 'dark' | 'system';

export const THEME_COOKIE_NAME = 'mb_theme';
export const THEME_STORAGE_KEY = 'mb-theme-mode';

export function normalizeThemeMode(raw: string | null | undefined): ThemeMode {
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  return 'system';
}

export function resolveEffectiveTheme(
  mode: ThemeMode,
  systemPrefersDark: boolean,
): 'light' | 'dark' {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function applyThemeModeToDocument(mode: ThemeMode): 'light' | 'dark' {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return resolveEffectiveTheme(mode, false);
  }
  const prefersDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effective = resolveEffectiveTheme(mode, prefersDark);
  document.documentElement.classList.toggle('dark', effective === 'dark');
  document.documentElement.dataset.themeMode = mode;
  return effective;
}

/**
 * Minimal synchronous script executed in <head> before paint so Dark / System-Dark
 * users never see a white flash on initial load or refresh.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var m=localStorage.getItem('${THEME_STORAGE_KEY}');if(!m){var c=document.cookie.match(/(?:^|; )${THEME_COOKIE_NAME}=([^;]+)/);m=c?decodeURIComponent(c[1]):'system';}if(m!=='light'&&m!=='dark'&&m!=='system')m='system';var d=m==='dark'||(m==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',!!d);document.documentElement.dataset.themeMode=m;}catch(e){}})();`;
