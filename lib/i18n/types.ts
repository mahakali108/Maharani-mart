export type AppLocale = 'en' | 'hi';

export const LOCALE_COOKIE_NAME = 'mb_lang';
export const LOCALE_STORAGE_KEY = 'mb-lang';

export function normalizeLocale(raw: string | null | undefined): AppLocale {
  return raw?.trim().toLowerCase().startsWith('hi') ? 'hi' : 'en';
}

export interface AppDictionary {
  brand: {
    name: string;
    shortName: string;
    tagline: string;
    byline: string;
  };
  common: {
    searchPlaceholder: string;
    viewAll: string;
    explore: string;
    retry: string;
    save: string;
    cancel: string;
    apply: string;
    clear: string;
    loading: string;
    back: string;
    continueLabel: string;
    getStarted: string;
    inStock: string;
    outOfStock: string;
    moqLabel: string;
    mrpLabel: string;
    offLabel: string;
    itemsCount: string;
  };
  preferences: {
    languageLabel: string;
    english: string;
    hindi: string;
    themeLabel: string;
    themeLight: string;
    themeDark: string;
    themeSystem: string;
    appearanceTitle: string;
    appearanceSubtitle: string;
  };
  nav: {
    home: string;
    catalog: string;
    categories: string;
    brands: string;
    beautyZone: string;
    favorites: string;
    cart: string;
    orders: string;
    account: string;
    support: string;
    notifications: string;
    deliverTo: string;
  };
  onboarding: {
    eyebrow: string;
    headline: string;
    subheadline: string;
    highlightBeautyTitle: string;
    highlightBeautyDesc: string;
    highlightWholesaleTitle: string;
    highlightWholesaleDesc: string;
    highlightTrustedTitle: string;
    highlightTrustedDesc: string;
    chooseLanguage: string;
    chooseTheme: string;
    signInCta: string;
    registerCta: string;
    legalNote: string;
  };
  auth: {
    signInTitle: string;
    signInSubtitle: string;
    mobileTab: string;
    emailTab: string;
    otpTab: string;
    forgotPassword: string;
    newRetailerPrompt: string;
    registerShop: string;
    welcomeTourLink: string;
    acceptTermsLabel: string;
    acceptTermsError: string;
    showPassword: string;
    hidePassword: string;
  };
  home: {
    heroTitle: string;
    heroSubtitle: string;
    browseCatalog: string;
    exploreBeautyZone: string;
    categoriesHeading: string;
    beautyZoneHeading: string;
    beautyZoneSubtitle: string;
    bestSellersHeading: string;
    bestSellersSubtitle: string;
    trendingHeading: string;
    trendingSubtitle: string;
    recentlyAddedHeading: string;
    popularBrandsHeading: string;
    wholesaleDealsHeading: string;
    wholesaleDealsSubtitle: string;
    frequentlyOrderedHeading: string;
    recommendedHeading: string;
    recentlyViewedHeading: string;
    specialOffersHeading: string;
    emptyCatalogTitle: string;
    emptyCatalogSubtitle: string;
  };
  beautyZone: {
    eyebrow: string;
    title: string;
    subtitle: string;
    categoriesTitle: string;
    brandsTitle: string;
    bestSellersTitle: string;
    newArrivalsTitle: string;
    dealsTitle: string;
    allBeautyTitle: string;
    emptyTitle: string;
    emptySubtitle: string;
  };
  pdp: {
    addToCart: string;
    buyNow: string;
    wholesaleSlabs: string;
    moreFromBrand: string;
    similarProducts: string;
    frequentlyBoughtTogether: string;
    recentlyViewed: string;
    specifications: string;
  };
  wishlist: {
    title: string;
    subtitle: string;
    moveToCart: string;
    remove: string;
    emptyTitle: string;
    emptySubtitle: string;
  };
  account: {
    settingsHeading: string;
    languageAndTheme: string;
    profileAndShop: string;
    savedAddresses: string;
    myOrders: string;
    wishlist: string;
    membership: string;
    notifications: string;
    helpAndSupport: string;
    aboutMahaBazar: string;
    legalAndPolicies: string;
    securityAndSessions: string;
    signOut: string;
  };
}
