// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND } from '@/lib/brand';
import { getDictionary, normalizeLocale } from '@/lib/i18n';
import { enDictionary } from '@/lib/i18n/dictionaries/en';
import { hiDictionary } from '@/lib/i18n/dictionaries/hi';
import {
  applyThemeModeToDocument,
  normalizeThemeMode,
  resolveEffectiveTheme,
  THEME_COOKIE_NAME,
  THEME_STORAGE_KEY,
} from '@/lib/preferences/theme';
import {
  AppPreferencesProvider,
  LanguageSelector,
  ThemeModeSelector,
} from '@/components/preferences/app-preferences-provider';
import { MahaBazarLogo } from '@/components/brand/maha-bazar-logo';
import { WelcomeExperience } from '@/components/onboarding/welcome-experience';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/welcome',
}));

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const path = prefix ? `${prefix}.${k}` : k;
    return v && typeof v === 'object' && !Array.isArray(v)
      ? flattenKeys(v as Record<string, unknown>, path)
      : [path];
  });
}

function getValueByPath(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.cookie = `${THEME_COOKIE_NAME}=; Max-Age=0; path=/`;
  document.documentElement.classList.remove('dark');
});

describe('Maha Bazar by Maharani — Theme 8, Bilingual (EN/HI), Logo & Cross-Platform Parity', () => {
  it('enforces complete key-for-key parity between English and Hindi dictionaries with Devanagari copy', () => {
    const enKeys = flattenKeys(enDictionary as unknown as Record<string, unknown>).sort();
    const hiKeys = flattenKeys(hiDictionary as unknown as Record<string, unknown>).sort();
    expect(hiKeys).toEqual(enKeys);

    for (const key of hiKeys) {
      const val = getValueByPath(hiDictionary as unknown as Record<string, unknown>, key);
      expect(typeof val, `Hindi key ${key} must be a string`).toBe('string');
      expect((val as string).trim().length, `Hindi key ${key} must not be empty`).toBeGreaterThan(0);
    }

    // Core Hindi UI strings contain genuine Devanagari script
    expect(hiDictionary.brand.tagline).toMatch(/[\u0900-\u097F]/);
    expect(hiDictionary.nav.home).toBe('होम');
    expect(hiDictionary.nav.beautyZone).toBe('ब्यूटी ज़ोन');
    expect(hiDictionary.common.getStarted).toBe('शुरू करें');
    expect(normalizeLocale('hi-IN')).toBe('hi');
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('fr')).toBe('en');
  });

  it('resolves Light, Dark, and System Default theme modes and applies dark class cleanly', () => {
    expect(normalizeThemeMode('light')).toBe('light');
    expect(normalizeThemeMode('dark')).toBe('dark');
    expect(normalizeThemeMode('system')).toBe('system');
    expect(normalizeThemeMode('unknown')).toBe('system');

    expect(resolveEffectiveTheme('light', true)).toBe('light');
    expect(resolveEffectiveTheme('dark', false)).toBe('dark');
    expect(resolveEffectiveTheme('system', true)).toBe('dark');
    expect(resolveEffectiveTheme('system', false)).toBe('light');

    expect(applyThemeModeToDocument('dark')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('dark');

    expect(applyThemeModeToDocument('light')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('light');
  });

  it('switches language and theme live in WelcomeExperience and persists both to storage', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    render(
      <AppPreferencesProvider initialLocale="en" initialThemeMode="light">
        <WelcomeExperience
          continueHref={null}
          footerLinks={[{ label: 'Terms & Conditions', href: '/legal/terms' }]}
        />
        <LanguageSelector />
        <ThemeModeSelector />
      </AppPreferencesProvider>,
    );

    expect(screen.getAllByText('Shop Smart. Live Better.').length).toBeGreaterThan(0);

    // Switch to Hindi
    const hindiButtons = screen.getAllByRole('button', { name: 'हिन्दी' });
    fireEvent.click(hindiButtons[0]!);
    expect(screen.getAllByText(getDictionary('hi').common.getStarted).length).toBeGreaterThan(0);
    expect(document.documentElement.lang).toBe('hi');

    // Switch to Dark mode
    const darkButtons = screen.getAllByRole('button', { name: getDictionary('hi').preferences.themeDark });
    fireEvent.click(darkButtons[0]!);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('renders Shopping Bag Option 2 + Crown mark with official brand name and tagline', () => {
    const { container } = render(<MahaBazarLogo size="lg" showWordmark showTagline />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByText(BRAND.shortName)).toBeTruthy();
    expect(screen.getByText(`by ${BRAND.brandFamily}`)).toBeTruthy();
    expect(screen.getByText('Shop Smart. Live Better.')).toBeTruthy();
  });

  it('keeps Native Android Theme 8, Hindi strings, Welcome, Email OTP, Beauty Zone, and Buy Now wired', () => {
    const stringsEn = read('android/app/src/main/res/values/strings.xml');
    const stringsHi = read('android/app/src/main/res/values-hi/strings.xml');
    const colorsXml = read('android/app/src/main/res/values/colors.xml');
    const maharaniStrings = read('android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/i18n/MaharaniStrings.kt');
    const loginScreen = read('android/feature/auth/src/main/kotlin/com/maharanitraders/feature/auth/LoginScreen.kt');
    const pdpScreen = read('android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/ProductDetailScreen.kt');
    const beautyScreen = read('android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/BeautyZoneScreen.kt');

    expect(stringsEn).toContain('Maha Bazar');
    expect(stringsHi).toContain('महा बाज़ार');
    expect(colorsXml).toContain('#E6008D');
    expect(colorsXml).toContain('#7900B8');
    expect(colorsXml).toContain('#160D20');
    expect(maharaniStrings).toContain('Shop Smart. Live Better.');
    expect(maharaniStrings).toContain('स्मार्ट खरीदारी। बेहतर ज़िंदगी।');
    expect(loginScreen).toContain('LoginMode.EMAIL_OTP');
    expect(loginScreen).toContain('PASSWORD_TOGGLE');
    expect(pdpScreen).toContain('BUY_NOW');
    expect(beautyScreen).toContain('BeautyZoneScreen');
  });
});
