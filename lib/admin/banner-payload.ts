/**
 * The banner row written by the admin studio — and nothing else.
 *
 * WHY THIS IS NOT IN `banners-actions.ts`
 * A `'use server'` module may only export async functions. `buildPayload` is a
 * pure, synchronous mapper, so exporting it from the action file fails the
 * Next.js production build ("Server Actions must be async functions") even
 * though typecheck, lint and the test suite all pass. It lives here so a test
 * can import it directly.
 *
 * WHY IT IS TESTED AT ALL
 * A field can exist in the form, be accepted by the schema, and still never
 * reach the database: a missing key in a hand-built object is invisible to the
 * type checker. `image_url_android` and `image_url_pwa` were dropped exactly
 * that way for a whole commit. `tests/banner-payload-roundtrip.test.ts` asserts
 * the payload itself, not the schema.
 */

import {
  bannerStudioSchema,
  checkBannerDestination,
  readLayout,
  readRecurring,
} from '@/lib/admin/banner-studio';
import { bannerScheduleInstants } from '@/lib/retailer/banner-target';
import { isBannerPlacement } from '@/lib/storefront/banner-placements';

/** The validated shape the create/edit form produces. */
export type BannerStudioInput = ReturnType<typeof bannerStudioSchema.parse>;

/** Split a comma-separated placement field into canonical keys. */
export function placementValue(raw: string): string {
  const keys = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => isBannerPlacement(entry));
  return keys.length ? [...new Set(keys)].join(',') : 'homepage_hero';
}

/**
 * Devices are stored as `text[]`. An empty selection means every device — not
 * none — so a banner with no device boxes ticked is not silently hidden.
 */
export function deviceValue(raw: string): string[] {
  const values = raw.split(',');
  const cleaned = values.map((value) => value.trim()).filter(Boolean);
  return cleaned.length ? cleaned : ['mobile', 'tablet', 'desktop'];
}

/**
 * The row written to `banners`.
 *
 * Every field the form collects must appear here. When adding a column to the
 * studio, add it here in the same commit and assert it in the round-trip test.
 */
export function buildPayload(
  data: BannerStudioInput,
  options: { userId: string; status: 'draft' | 'scheduled' | 'published' }
): Record<string, unknown> {
  const schedule = bannerScheduleInstants(data.startsAt, data.endsAt);
  const layout = readLayout(data.layout, data.placement as never).layout;
  return {
    title: data.title,
    subtitle: data.subtitle || null,
    description: data.description || null,
    badge_text: data.badgeText || null,
    alt_text: data.altText || data.title,
    campaign_name: data.campaignName || null,
    image_url: data.imageUrl,
    image_url_mobile: data.imageUrlMobile || null,
    // Per-surface renditions (0115). Nullable REFERENCES to a file already in the
    // `banners` bucket — not a second copy. Omitting these from the payload was a
    // real bug: the pickers rendered, the schema accepted the value, and the row
    // never changed, so an operator could "save" Android artwork that was
    // silently discarded.
    image_url_android: data.imageUrlAndroid || null,
    image_url_pwa: data.imageUrlPwa || null,
    cta_label: data.ctaLabel || null,
    link_url: checkBannerDestination(data.linkUrl).href,
    area_id: data.areaId || null,
    sort_order: data.sortOrder,
    secondary_position: data.secondaryPosition ?? null,
    placement: placementValue(data.placement),
    target_devices: deviceValue(data.devices.join(',')),
    target_audience: data.audience,
    target_category_ids: data.categoryIds,
    target_brand_ids: data.brandIds,
    target_product_ids: data.productIds,
    // Per-retailer scope (0115). An empty array means every retailer.
    target_retailer_ids: data.retailerIds,
    starts_at: schedule.startsAt,
    ends_at: schedule.endsAt,
    timezone: data.timezone,
    show_countdown: !!data.showCountdown,
    variants_enabled: data.variantsEnabled !== false,
    bg_color: data.bgColor || null,
    text_color: data.textColor || null,
    gradient_from: data.gradientFrom || null,
    gradient_to: data.gradientTo || null,
    overlay_opacity: data.overlayOpacity,
    layout,
    recurring: readRecurring(data.recurring) ?? {},
    status: options.status,
    updated_by: options.userId,
    updated_at: new Date().toISOString(),
  };
}
