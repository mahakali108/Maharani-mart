/**
 * Banner placements — the vocabulary shared by the Super Admin studio, the
 * storefront, the mobile API and the native app.
 *
 * A placement is a *slot*, not a banner. One banner may be enabled for several
 * slots (a festival creative belongs on the homepage hero AND in the Deals
 * rail), and one slot may hold several banners shown in `sort_order`.
 *
 * Nothing here decides eligibility: `lib/storefront/banner-eligibility.ts` is
 * the single rule that answers "may this banner appear here, for this viewer,
 * right now". This module only names and describes the slots.
 */

export const BANNER_PLACEMENTS = [
  'homepage_hero',
  'homepage_secondary',
  'beauty_zone',
  'category',
  'brand',
  'product',
  'deals',
  'offers',
  'app_home',
  'checkout_strip',
] as const;

export type BannerPlacement = (typeof BANNER_PLACEMENTS)[number];

export interface BannerPlacementConfig {
  /** Stable key persisted on the row. */
  key: BannerPlacement;
  /** Operator-facing name. */
  label: string;
  /** Where an operator will actually see it. */
  surface: string;
  /** One-line explanation of the slot's job. */
  description: string;
  /** Preferred desktop artwork ratio (width / height). */
  desktopRatio: number;
  /** Preferred mobile artwork ratio (width / height). */
  mobileRatio: number;
  /** Nesting: this slot can be narrowed to specific rows of the target table. */
  targetable: boolean;
}

export const BANNER_PLACEMENT_CONFIG: Record<BannerPlacement, BannerPlacementConfig> = {
  homepage_hero: {
    key: 'homepage_hero',
    label: 'Homepage hero',
    surface: 'Retailer home — main carousel',
    description: 'The primary rotating carousel at the top of the shop.',
    desktopRatio: 3,
    mobileRatio: 4 / 3,
    targetable: false,
  },
  homepage_secondary: {
    key: 'homepage_secondary',
    label: 'Homepage secondary',
    surface: 'Retailer home — strip under the hero',
    description: 'A slim secondary strip for a second message on the same screen.',
    desktopRatio: 4,
    mobileRatio: 2,
    targetable: false,
  },
  beauty_zone: {
    key: 'beauty_zone',
    label: 'Beauty Zone',
    surface: 'Beauty Zone page',
    description: 'Promotional slot inside the Beauty Zone.',
    desktopRatio: 3,
    mobileRatio: 4 / 3,
    targetable: false,
  },
  category: {
    key: 'category',
    label: 'Category page',
    surface: 'Category detail',
    description: 'Shown when a shopper opens one of the targeted categories.',
    desktopRatio: 3,
    mobileRatio: 4 / 3,
    targetable: true,
  },
  brand: {
    key: 'brand',
    label: 'Brand page',
    surface: 'Brand detail',
    description: 'Shown when a shopper opens one of the targeted brands.',
    desktopRatio: 3,
    mobileRatio: 4 / 3,
    targetable: true,
  },
  product: {
    key: 'product',
    label: 'Product page',
    surface: 'Product detail',
    description: 'Shown when a shopper opens one of the targeted products.',
    desktopRatio: 4,
    mobileRatio: 2,
    targetable: true,
  },
  deals: {
    key: 'deals',
    label: 'Deals page',
    surface: 'Deals rail / catalogue offers',
    description: 'Runs beside the live deals and quantity offers.',
    desktopRatio: 3,
    mobileRatio: 4 / 3,
    targetable: false,
  },
  offers: {
    key: 'offers',
    label: 'Offers page',
    surface: 'Schemes and offers',
    description: 'Runs with the distributor’s live schemes.',
    desktopRatio: 3,
    mobileRatio: 4 / 3,
    targetable: false,
  },
  app_home: {
    key: 'app_home',
    label: 'Android home',
    surface: 'Native app home screen',
    description: 'The native app’s own home placement (not a WebView).',
    desktopRatio: 3,
    mobileRatio: 4 / 3,
    targetable: false,
  },
  checkout_strip: {
    key: 'checkout_strip',
    label: 'Checkout strip',
    surface: 'Cart and checkout',
    description: 'A slim, non-blocking strip shown during checkout.',
    desktopRatio: 5,
    mobileRatio: 3,
    targetable: false,
  },
};

export function isBannerPlacement(value: unknown): value is BannerPlacement {
  return typeof value === 'string' && (BANNER_PLACEMENTS as readonly string[]).includes(value);
}

/** Labels for a `<select>`. Order matches the operator's mental model. */
export const BANNER_PLACEMENT_OPTIONS = BANNER_PLACEMENTS.map((key) => ({
  value: key,
  label: BANNER_PLACEMENT_CONFIG[key].label,
  surface: BANNER_PLACEMENT_CONFIG[key].surface,
}));

/** Placements that accept a category / brand / product target. */
export function placementSupportsTargeting(placement: BannerPlacement): boolean {
  return BANNER_PLACEMENT_CONFIG[placement].targetable;
}

/** Target rows the placement compares against, or `null` when it is not scoped. */
export function placementTargetColumn(placement: BannerPlacement): 'category' | 'brand' | 'product' | null {
  if (placement === 'category') return 'category';
  if (placement === 'brand') return 'brand';
  if (placement === 'product') return 'product';
  return null;
}

/* -------------------------------------------------------------------------- */
/* Devices and audiences                                                       */
/* -------------------------------------------------------------------------- */

export const BANNER_DEVICES = ['mobile', 'tablet', 'desktop'] as const;
export type BannerDevice = (typeof BANNER_DEVICES)[number];

export const BANNER_DEVICE_LABELS: Record<BannerDevice, string> = {
  mobile: 'Mobile',
  tablet: 'Tablet',
  desktop: 'Desktop',
};

/**
 * `android` / `pwa` are stored on the row as surface preferences in addition to
 * the three viewports. They let an operator publish a campaign to the native
 * app only (its own artwork and CTA copy) without shipping a new build.
 */
export const BANNER_SURFACES = ['web', 'android', 'pwa'] as const;
export type BannerSurface = (typeof BANNER_SURFACES)[number];

export const BANNER_TARGET_DEVICES = ['mobile', 'tablet', 'desktop', 'android', 'pwa'] as const;
export type BannerTargetDevice = (typeof BANNER_TARGET_DEVICES)[number];

export const BANNER_AUDIENCES = ['all', 'guest', 'retailer'] as const;
export type BannerAudience = (typeof BANNER_AUDIENCES)[number];

export const BANNER_AUDIENCE_LABELS: Record<BannerAudience, string> = {
  all: 'Everyone who can see the slot',
  guest: 'Guests only (no retailer pricing context)',
  retailer: 'Signed-in retailers only',
};

/** Normalise a stored `target_devices` array; unknown entries are dropped. */
export function sanitizeTargetDevices(value: unknown): BannerTargetDevice[] {
  if (!Array.isArray(value)) return [...BANNER_TARGET_DEVICES];
  const seen = new Set<BannerTargetDevice>();
  for (const entry of value) {
    if (typeof entry === 'string' && (BANNER_TARGET_DEVICES as readonly string[]).includes(entry)) {
      seen.add(entry as BannerTargetDevice);
    }
  }
  return seen.size ? [...seen] : [...BANNER_TARGET_DEVICES];
}

export function sanitizeAudience(value: unknown): BannerAudience {
  return typeof value === 'string' && (BANNER_AUDIENCES as readonly string[]).includes(value)
    ? (value as BannerAudience)
    : 'all';
}

/** Everything an operator can filter the banner list by. */
export const BANNER_LIST_STATUSES = [
  'all',
  'live',
  'draft',
  'scheduled',
  'expired',
  'paused',
  'archived',
] as const;
export type BannerListStatus = (typeof BANNER_LIST_STATUSES)[number];

export const BANNER_LIST_SORTS = ['updated', 'priority', 'performance', 'start'] as const;
export type BannerListSort = (typeof BANNER_LIST_SORTS)[number];
