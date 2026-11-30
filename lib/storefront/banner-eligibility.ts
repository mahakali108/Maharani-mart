import {
  isBannerVisible,
  type ScheduledBanner,
} from '@/lib/retailer/banner-target';
import {
  type BannerAudience,
  type BannerDevice,
  type BannerPlacement,
  type BannerSurface,
  sanitizeAudience,
  sanitizeTargetDevices,
} from '@/lib/storefront/banner-placements';

/**
 * THE single eligibility rule for a public banner.
 *
 * Every surface that renders a banner — the web home, the category page, the
 * deals rail, the mobile `/home` payload and (through that payload) the native
 * app — asks this module. Requirements 66/67 (never show expired or unpublished
 * banners) and 84–90 (targeting) are therefore enforced in one place instead of
 * being re-implemented per screen.
 *
 * It EXTENDS the existing, tested `isBannerVisible` (active + area + IST
 * schedule window) rather than replacing it, so every banner that renders today
 * keeps rendering: a row with the new columns at their defaults is eligible
 * exactly when it was before.
 */

/** The stored shape this module reads. Extra columns are ignored. */
export interface StoredBanner extends ScheduledBanner {
  id: string;
  status?: string | null;
  placement?: string | null;
  target_devices?: string[] | null;
  target_audience?: string | null;
  target_category_ids?: string[] | null;
  target_brand_ids?: string[] | null;
  target_product_ids?: string[] | null;
  /** Retailers this banner is scoped to. Empty/absent = every retailer. */
  target_retailer_ids?: string[] | null;
  variants_enabled?: boolean | null;
  sort_order?: number | null;
}

export interface BannerViewer {
  /** Signed in with a retailer pricing context. */
  isRetailer: boolean;
  /** The viewer's area, used by the pre-existing area targeting. */
  areaId: string | null;
  /** Viewport class, from `resolveDeviceClass` on the server. */
  device: BannerDevice;
  /** Which client is asking. */
  surface: BannerSurface;
  /**
   * The signed-in retailer's `retailers.id`, or null for a guest. Used only by
   * `retailerTargetMatches`; a banner scoped to retailers is never shown to a
   * viewer who does not say who they are.
   */
  retailerId?: string | null;
  /** Category / brand / product currently open, for scoped placements. */
  context?: {
    categoryId?: string | null;
    brandId?: string | null;
    productId?: string | null;
  };
}

/**
 * Archived and drafted banners are never public. 'scheduled' is public-capable:
 * the window in `isBannerVisible` is what keeps a future banner hidden, so an
 * operator may mark a campaign scheduled without any risk of it leaking early.
 */
const PUBLIC_STATUSES = new Set(['published', 'scheduled']);

function includesAll(haystack: string[] | null | undefined): string[] {
  return Array.isArray(haystack) ? haystack.filter((entry): entry is string => typeof entry === 'string') : [];
}

/**
 * Does the device/surface filter admit this viewer?
 *
 * `android` and `pwa` are SURFACE preferences (a campaign can target the native
 * app only). The three viewport values are DEVICE preferences. A row passes when
 * it has no preference at all, or when either kind of preference matches.
 */
export function deviceTargetMatches(banner: StoredBanner, viewer: BannerViewer): boolean {
  const targets = sanitizeTargetDevices(banner.target_devices);
  if (targets.length === 0) return true;
  const surfaceKeys: BannerTargetDeviceLike[] = [viewer.surface];
  if (viewer.surface === 'pwa') surfaceKeys.push('web');
  return targets.some(
    (target) => target === viewer.device || (surfaceKeys as string[]).includes(target)
  );
}

type BannerTargetDeviceLike = BannerSurface;

/** Does the audience filter admit this viewer? */
export function audienceTargetMatches(banner: StoredBanner, viewer: BannerViewer): boolean {
  const audience: BannerAudience = sanitizeAudience(banner.target_audience);
  if (audience === 'all') return true;
  if (audience === 'retailer') return viewer.isRetailer;
  return !viewer.isRetailer;
}

/**
 * Does the per-retailer scope admit this viewer?
 *
 * An EMPTY list means "every retailer" — the behaviour of every banner that
 * existed before the scope was added, and the safe default for a banner created
 * without one. A NON-empty list admits only the retailers listed, and refuses a
 * viewer with no retailer id: a banner meant for specific shops must never fall
 * back to everyone just because the caller did not identify itself.
 *
 * The check runs on the server (the retailer id comes from the authenticated
 * session, never from the request), so a shop cannot widen its own view by
 * editing a query string.
 */
export function retailerTargetMatches(banner: StoredBanner, viewer: BannerViewer): boolean {
  const targets = includesAll(banner.target_retailer_ids);
  if (targets.length === 0) return true;
  return !!viewer.retailerId && targets.includes(viewer.retailerId);
}

/**
 * Does the scoped placement's target list admit the open page?
 *
 * A scoped placement with an EMPTY target list is unscoped: it runs everywhere
 * that slot appears. That is what keeps an operator from having to re-target a
 * banner for each of forty categories, and what keeps existing rows (which have
 * no targets) behaving exactly as they do today.
 */
export function placementTargetMatches(banner: StoredBanner, placement: BannerPlacement, viewer: BannerViewer): boolean {
  if (placement === 'category') {
    const targets = includesAll(banner.target_category_ids);
    return targets.length === 0 || (!!viewer.context?.categoryId && targets.includes(viewer.context.categoryId));
  }
  if (placement === 'brand') {
    const targets = includesAll(banner.target_brand_ids);
    return targets.length === 0 || (!!viewer.context?.brandId && targets.includes(viewer.context.brandId));
  }
  if (placement === 'product') {
    const targets = includesAll(banner.target_product_ids);
    return targets.length === 0 || (!!viewer.context?.productId && targets.includes(viewer.context.productId));
  }
  return true;
}

/** The banner's placements as a set; an unreadable value falls back to today's slot. */
export function bannerPlacements(banner: StoredBanner): BannerPlacement[] {
  return bannerPlacementKeys(banner.placement);
}

/** Same rule, for callers that only hold the stored string. */
export function bannerPlacementKeys(placement: string | null | undefined): BannerPlacement[] {
  const value = placement;
  if (typeof value === 'string' && value.trim()) {
    // A single column value is the normal case; comma-separation is accepted so
    // one row can serve several slots without a join table.
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean) as BannerPlacement[];
  }
  return ['homepage_hero'];
}

export interface EligibilityResult {
  eligible: boolean;
  /** Why a banner was refused. Admin-only diagnostics; never rendered publicly. */
  reason: 'status' | 'schedule' | 'area' | 'placement' | 'device' | 'audience' | 'context' | 'retailer' | null;
}

/**
 * Is this banner allowed in `placement`, for this viewer, at `now`?
 *
 * Order is deliberate: the cheap, absolute rules (status, schedule) run first so
 * a banner that is not live cannot be admitted by a targeting mistake.
 */
export function evaluateBannerEligibility(
  banner: StoredBanner,
  placement: BannerPlacement,
  viewer: BannerViewer,
  now: number
): EligibilityResult {
  const status = (banner.status ?? 'published').trim().toLowerCase();
  if (!PUBLIC_STATUSES.has(status)) return { eligible: false, reason: 'status' };
  if (!isBannerVisible(banner, viewer.areaId, now)) return { eligible: false, reason: 'schedule' };
  if (!bannerPlacements(banner).includes(placement)) return { eligible: false, reason: 'placement' };
  if (!deviceTargetMatches(banner, viewer)) return { eligible: false, reason: 'device' };
  if (!audienceTargetMatches(banner, viewer)) return { eligible: false, reason: 'audience' };
  if (!retailerTargetMatches(banner, viewer)) return { eligible: false, reason: 'retailer' };
  if (!placementTargetMatches(banner, placement, viewer)) return { eligible: false, reason: 'context' };
  return { eligible: true, reason: null };
}

/**
 * Filter and order the banners for one slot.
 *
 * Ordering matches the admin's own list: `sort_order` ascending, then `id`, so
 * an operator's drag order is what a shopper sees. `secondary_position` breaks
 * ties for the secondary strip.
 */
export function selectEligibleBanners<T extends StoredBanner>(
  banners: T[],
  placement: BannerPlacement,
  viewer: BannerViewer,
  now: number,
  limit?: number
): T[] {
  const eligible = banners.filter((banner) => evaluateBannerEligibility(banner, placement, viewer, now).eligible);
  eligible.sort(
    (a, b) =>
      (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
      ((a as unknown as { secondary_position?: number | null }).secondary_position ?? 0) -
        ((b as unknown as { secondary_position?: number | null }).secondary_position ?? 0) ||
      a.id.localeCompare(b.id)
  );
  return limit === undefined ? eligible : eligible.slice(0, limit);
}

/** Server-side viewport class from a user agent. Mobile-first, like the app. */
export function resolveDeviceClass(userAgent: string | null | undefined): BannerDevice {
  const agent = (userAgent ?? '').toLowerCase();
  if (!agent) return 'mobile';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/.test(agent)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/.test(agent)) return 'mobile';
  return 'desktop';
}

/**
 * Native-app banners: the same rule, with the surface pinned to `android`.
 * Exported so the mobile payload and its tests share one entry point.
 */
export function selectAndroidHomeBanners<T extends StoredBanner>(banners: T[], viewer: Omit<BannerViewer, 'surface'>, now: number): T[] {
  const mobile = selectEligibleBanners(banners, 'app_home', { ...viewer, surface: 'android' }, now, undefined);
  const home = selectEligibleBanners(banners, 'homepage_hero', { ...viewer, surface: 'android' }, now, undefined);
  // A campaign placed on BOTH slots must appear once on the home screen.
  const seen = new Set<string>();
  return [...home, ...mobile].filter((banner) => {
    if (seen.has(banner.id)) return false;
    seen.add(banner.id);
    return true;
  });
}
