import { BRAND } from '@/lib/brand';
import type { AppLocale } from '@/lib/i18n';
import type { ThemeMode } from '@/lib/preferences/theme';

export const HOME_SECTION_KEYS = [
  'promo_banners',
  'categories',
  'beauty_zone',
  'special_offers',
  'best_sellers',
  'trending',
  'wholesale_deals',
  'recently_added',
  'popular_brands',
  'frequently_ordered',
  'recommended',
  'recently_viewed',
] as const;

export type HomeSectionKey = (typeof HOME_SECTION_KEYS)[number];

export interface StorefrontHomeSectionConfig {
  sectionKey: HomeSectionKey;
  titleEn: string;
  titleHi: string;
  displayOrder: number;
  isEnabled: boolean;
}

export interface StorefrontAppearanceConfig {
  defaultThemeMode: ThemeMode;
  defaultLocale: AppLocale;
  bilingualEnabled: boolean;
  beautyZoneEnabled: boolean;
  logoAssetPath: string | null;
  splashLightAssetPath: string | null;
  splashDarkAssetPath: string | null;
  splashHeadlineEn: string;
  splashHeadlineHi: string;
  splashTaglineEn: string;
  splashTaglineHi: string;
}

export interface StorefrontTranslationOverride {
  translationKey: string;
  valueEn: string;
  valueHi: string;
  updatedAt?: string;
}

export interface StorefrontExperienceSnapshot {
  sections: StorefrontHomeSectionConfig[];
  appearance: StorefrontAppearanceConfig;
  translations: StorefrontTranslationOverride[];
}

export const DEFAULT_HOME_SECTIONS: readonly StorefrontHomeSectionConfig[] = [
  { sectionKey: 'promo_banners', titleEn: 'Promotional Banners', titleHi: 'प्रमोशनल बैनर', displayOrder: 1, isEnabled: true },
  { sectionKey: 'categories', titleEn: 'Shop by Category', titleHi: 'श्रेणी के अनुसार खरीदें', displayOrder: 2, isEnabled: true },
  { sectionKey: 'beauty_zone', titleEn: 'Beauty Zone', titleHi: 'ब्यूटी ज़ोन', displayOrder: 3, isEnabled: true },
  { sectionKey: 'special_offers', titleEn: 'Special Offers', titleHi: 'विशेष ऑफ़र', displayOrder: 4, isEnabled: true },
  { sectionKey: 'best_sellers', titleEn: 'Best Sellers', titleHi: 'सबसे ज़्यादा बिकने वाले', displayOrder: 5, isEnabled: true },
  { sectionKey: 'trending', titleEn: 'Trending Products', titleHi: 'ट्रेंडिंग उत्पाद', displayOrder: 6, isEnabled: true },
  { sectionKey: 'wholesale_deals', titleEn: 'Wholesale Deals', titleHi: 'थोक डील्स और स्लैब बचत', displayOrder: 7, isEnabled: true },
  { sectionKey: 'recently_added', titleEn: 'Recently Added', titleHi: 'नए जोड़े गए उत्पाद', displayOrder: 8, isEnabled: true },
  { sectionKey: 'popular_brands', titleEn: 'Popular Brands', titleHi: 'लोकप्रिय ब्रांड्स', displayOrder: 9, isEnabled: true },
  { sectionKey: 'frequently_ordered', titleEn: 'Frequently Ordered', titleHi: 'बार-बार मँगाए गए', displayOrder: 10, isEnabled: true },
  { sectionKey: 'recommended', titleEn: 'Recommended Products', titleHi: 'सुझाए गए उत्पाद', displayOrder: 11, isEnabled: true },
  { sectionKey: 'recently_viewed', titleEn: 'Recently Viewed', titleHi: 'हाल ही में देखे गए', displayOrder: 12, isEnabled: true },
];

export const DEFAULT_APPEARANCE_CONFIG: StorefrontAppearanceConfig = {
  defaultThemeMode: 'system',
  defaultLocale: 'en',
  bilingualEnabled: true,
  beautyZoneEnabled: true,
  logoAssetPath: null,
  splashLightAssetPath: null,
  splashDarkAssetPath: null,
  splashHeadlineEn: BRAND.name,
  splashHeadlineHi: BRAND.name,
  splashTaglineEn: BRAND.tagline,
  splashTaglineHi: 'स्मार्ट खरीदारी। बेहतर ज़िंदगी।',
};

function isHomeSectionKey(v: unknown): v is HomeSectionKey {
  return typeof v === 'string' && (HOME_SECTION_KEYS as readonly string[]).includes(v);
}

/**
 * Loads the published Storefront Experience configuration (Homepage Sections,
 * Theme & Appearance, Logo & Splash, and Language Content overrides).
 *
 * Gracefully falls back to canonical code defaults if migration 0112 has not
 * yet been applied to an external database or if the caller is unauthenticated.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadStorefrontExperience(supabase: any): Promise<StorefrontExperienceSnapshot> {
  try {
    const [sectionsRes, appearanceRes, translationsRes] = await Promise.all([
      supabase
        .from('storefront_home_sections')
        .select('section_key, title_en, title_hi, display_order, is_enabled')
        .order('display_order', { ascending: true }),
      supabase
        .from('storefront_appearance_settings')
        .select(
          'default_theme_mode, default_locale, bilingual_enabled, beauty_zone_enabled, logo_asset_path, splash_light_asset_path, splash_dark_asset_path, splash_headline_en, splash_headline_hi, splash_tagline_en, splash_tagline_hi',
        )
        .eq('singleton_key', 'default')
        .maybeSingle(),
      supabase
        .from('storefront_ui_translations')
        .select('translation_key, value_en, value_hi, updated_at')
        .order('translation_key', { ascending: true }),
    ]);

    const rawSections = Array.isArray(sectionsRes?.data) ? sectionsRes.data : [];
    const byKey = new Map<HomeSectionKey, StorefrontHomeSectionConfig>();
    for (const def of DEFAULT_HOME_SECTIONS) {
      byKey.set(def.sectionKey, { ...def });
    }
    for (const row of rawSections) {
      if (!row || !isHomeSectionKey(row.section_key)) continue;
      const fallback = byKey.get(row.section_key)!;
      byKey.set(row.section_key, {
        sectionKey: row.section_key,
        titleEn: typeof row.title_en === 'string' && row.title_en.trim() ? row.title_en.trim() : fallback.titleEn,
        titleHi: typeof row.title_hi === 'string' && row.title_hi.trim() ? row.title_hi.trim() : fallback.titleHi,
        displayOrder: typeof row.display_order === 'number' ? row.display_order : fallback.displayOrder,
        isEnabled: typeof row.is_enabled === 'boolean' ? row.is_enabled : fallback.isEnabled,
      });
    }
    const sections = [...byKey.values()].sort((a, b) => a.displayOrder - b.displayOrder);

    const appRow = appearanceRes?.data;
    const appearance: StorefrontAppearanceConfig = appRow
      ? {
          defaultThemeMode:
            appRow.default_theme_mode === 'light' ||
            appRow.default_theme_mode === 'dark' ||
            appRow.default_theme_mode === 'system'
              ? appRow.default_theme_mode
              : DEFAULT_APPEARANCE_CONFIG.defaultThemeMode,
          defaultLocale: appRow.default_locale === 'hi' ? 'hi' : 'en',
          bilingualEnabled:
            typeof appRow.bilingual_enabled === 'boolean'
              ? appRow.bilingual_enabled
              : DEFAULT_APPEARANCE_CONFIG.bilingualEnabled,
          beautyZoneEnabled:
            typeof appRow.beauty_zone_enabled === 'boolean'
              ? appRow.beauty_zone_enabled
              : DEFAULT_APPEARANCE_CONFIG.beautyZoneEnabled,
          logoAssetPath: typeof appRow.logo_asset_path === 'string' ? appRow.logo_asset_path : null,
          splashLightAssetPath:
            typeof appRow.splash_light_asset_path === 'string' ? appRow.splash_light_asset_path : null,
          splashDarkAssetPath:
            typeof appRow.splash_dark_asset_path === 'string' ? appRow.splash_dark_asset_path : null,
          splashHeadlineEn:
            typeof appRow.splash_headline_en === 'string' && appRow.splash_headline_en.trim()
              ? appRow.splash_headline_en.trim()
              : DEFAULT_APPEARANCE_CONFIG.splashHeadlineEn,
          splashHeadlineHi:
            typeof appRow.splash_headline_hi === 'string' && appRow.splash_headline_hi.trim()
              ? appRow.splash_headline_hi.trim()
              : DEFAULT_APPEARANCE_CONFIG.splashHeadlineHi,
          splashTaglineEn:
            typeof appRow.splash_tagline_en === 'string' && appRow.splash_tagline_en.trim()
              ? appRow.splash_tagline_en.trim()
              : DEFAULT_APPEARANCE_CONFIG.splashTaglineEn,
          splashTaglineHi:
            typeof appRow.splash_tagline_hi === 'string' && appRow.splash_tagline_hi.trim()
              ? appRow.splash_tagline_hi.trim()
              : DEFAULT_APPEARANCE_CONFIG.splashTaglineHi,
        }
      : { ...DEFAULT_APPEARANCE_CONFIG };

    const rawTranslations = Array.isArray(translationsRes?.data) ? translationsRes.data : [];
    const translations: StorefrontTranslationOverride[] = rawTranslations
      .filter(
        (r: Record<string, unknown>) =>
          typeof r?.translation_key === 'string' &&
          typeof r?.value_en === 'string' &&
          typeof r?.value_hi === 'string',
      )
      .map((r: Record<string, unknown>) => ({
        translationKey: String(r.translation_key),
        valueEn: String(r.value_en),
        valueHi: String(r.value_hi),
        updatedAt: typeof r.updated_at === 'string' ? r.updated_at : undefined,
      }));

    return { sections, appearance, translations };
  } catch {
    return {
      sections: DEFAULT_HOME_SECTIONS.map((s) => ({ ...s })),
      appearance: { ...DEFAULT_APPEARANCE_CONFIG },
      translations: [],
    };
  }
}
