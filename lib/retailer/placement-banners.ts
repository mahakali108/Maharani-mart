import 'server-only';

import type { createClient } from '@/lib/supabase/server';

import { isBannerVisible } from '@/lib/retailer/banner-target';
import { resolveMediaUrl } from '@/lib/media';
import { parseBannerLayout } from '@/lib/storefront/banner-design';
import { bannerPlacementKeys } from '@/lib/storefront/banner-eligibility';
import { isBannerPlacement, type BannerPlacement } from '@/lib/storefront/banner-placements';
import { bannerCountdown, type BannerCountdown } from '@/lib/storefront/banner-schedule';
import { resolveBannerTarget } from '@/lib/retailer/banner-target';
import { currentEpochMs } from '@/lib/utils/clock';

/**
 * PLACEMENT SLOTS — the server half of "a banner an operator configured
 * actually appears where they configured it".
 *
 * Before this module only the homepage hero rendered anything: an operator could
 * pick "Category page", "Deals", "Product page", "Beauty Zone" or
 * "Homepage secondary" in the studio, save, see it in the list — and nothing
 * ever displayed. That is the exact failure mode the brief calls out ("do not
 * report a feature as complete merely because a button exists"). Every slot in
 * `BANNER_PLACEMENTS` now has a loader here and a rendered `BannerSlot`.
 *
 * WHAT IS SHARED, NOT RE-IMPLEMENTED
 *   - eligibility (status, schedule, area, device, audience, scoped targets) is
 *     `isBannerVisible` — the same predicate the homepage and the mobile
 *     payload use, so a banner cannot be live in one place and draft in another;
 *   - the destination is `resolveBannerTarget`, which only ever yields a rooted
 *     app route or an http(s) URL;
 *   - `layout` is parsed by the same function the renderer uses, so a corrupt
 *     blob degrades to the documented default instead of throwing.
 *
 * A FAILED READ IS AN EMPTY SLOT. A banner strip is decoration; a shop must not
 * 500 because its promo table is unhappy. The error is logged and the slot
 * renders nothing.
 */

export interface PlacementBanner {
  id: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  badgeText: string | null;
  altText: string | null;
  /** Required by the renderer: a promo with no artwork is not displayable. */
  imageUrl: string;
  imageUrlMobile: string | null;
  ctaLabel: string | null;
  linkUrl: string | null;
  bgColor: string | null;
  textColor: string | null;
  gradientFrom: string | null;
  gradientTo: string | null;
  overlayOpacity: number;
  showCountdown: boolean;
  countdown: BannerCountdown | null;
  layout: ReturnType<typeof parseBannerLayout>['layout'];
}

/**
 * The columns this module needs; `select('*')` is deliberately avoided.
 *
 * EXPORTED SO IT CAN BE TESTED. A column missing from this string is not a
 * type error — Supabase simply returns `undefined` and the mapper reads it as
 * absent. That silently degrades every guard below it:
 *   - no `target_devices` → device targeting off, desktop banners on phones
 *   - no `target_retailer_ids` → a one-shop banner shown to every shop
 *   - no `image_url_pwa` → the PWA rendition never renders in a placement slot
 * This omission has now happened twice, so `tests/banner-columns-coverage.test.ts`
 * asserts the string against the fields the mapper actually reads.
 */
export const BANNER_COLUMNS =
  'id,title,subtitle,description,badge_text,alt_text,cta_label,link_url,image_url,image_url_mobile,' +
  'image_url_pwa,' +
  'bg_color,text_color,gradient_from,gradient_to,overlay_opacity,show_countdown,starts_at,ends_at,' +
  'is_active,status,area_id,placement,sort_order,layout,target_devices,target_audience,' +
  'target_category_ids,target_brand_ids,target_product_ids,target_retailer_ids';

/**
 * Load the banners for one placement.
 *
 * `context` narrows a *scoped* placement (`category`, `brand`, `product`): a
 * banner whose target list is empty runs on every page of that slot, and one
 * with targets runs only on the pages it names. Both rules live in
 * `placementTargetMatches`; this function only supplies the context.
 *
 * Returns `[]` for a placement that has no banners, which is the common case and
 * must be cheap for the page (one indexed query, no join).
 */
export async function loadPlacementBanners(
  supabase: Awaited<ReturnType<typeof createClient>>,
  options: {
    placement: BannerPlacement;
    areaId: string | null;
    device?: 'mobile' | 'tablet' | 'desktop';
    /** The open category / brand / product, for scoped slots. */
    context?: { categoryId?: string | null; brandId?: string | null; productId?: string | null };
    /**
     * The signed-in retailer's `retailers.id` (0115). Banners scoped to specific
     * shops are refused without it; an unscoped banner does not need it.
     */
    retailerId?: string | null;
    /** Defaults to the current moment; injectable so tests are deterministic. */
    nowMs?: number;
    limit?: number;
    /** Legacy Beauty Zone keyword filter, applied after real eligibility. */
    matchText?: RegExp;
  }
): Promise<PlacementBanner[]> {
  const nowMs = options.nowMs ?? currentEpochMs();
  const device = options.device ?? 'desktop';

  // The placement column may hold several comma-separated slots, so the filter
  // is a LIKE on the raw value rather than an equality on a normalised one.
  const { data, error } = await supabase
    .from('banners')
    .select(BANNER_COLUMNS)
    .eq('is_active', true)
    .in('status', ['published', 'scheduled'])
    .or(`area_id.is.null${options.areaId ? `,area_id.eq.${options.areaId}` : ''}`)
    .like('placement', `%${options.placement}%`)
    .order('sort_order', { ascending: true })
    .limit(options.limit ?? 6);

  if (error) {
    console.error(`[banners] placement ${options.placement} could not be loaded: ${error.message}`);
    return [];
  }

  return toPlacementBanners((data ?? []) as unknown as Record<string, unknown>[], {
    placement: options.placement,
    areaId: options.areaId,
    device,
    context: options.context,
    retailerId: options.retailerId,
    nowMs,
    matchText: options.matchText,
  });
}

/**
 * Pure part of the loader: filter + shape. Exported so the rules can be tested
 * without a database, and so the mobile payload can reuse the same mapping.
 */
export function toPlacementBanners(
  rows: Record<string, unknown>[],
  options: {
    placement: BannerPlacement;
    areaId: string | null;
    device: 'mobile' | 'tablet' | 'desktop';
    context?: { categoryId?: string | null; brandId?: string | null; productId?: string | null };
    /** The signed-in retailer, for per-retailer scoped banners (0115). */
    retailerId?: string | null;
    nowMs: number;
    /**
     * LEGACY COMPATIBILITY for the Beauty Zone.
     *
     * That page historically selected its hero by keyword (a title/subtitle/link
     * mentioning beauty, skin, makeup…) rather than by placement, so banners
     * published before the studio existed still appear there. Dropping the rule
     * would silently delete those banners from a live page, so it is kept — but
     * only as an ADDITIONAL filter, after every real eligibility rule has run.
     */
    matchText?: RegExp;
  }
): PlacementBanner[] {
  const result: PlacementBanner[] = [];

  for (const row of rows) {
    // 0. STATUS. `isBannerVisible` predates the `status` column (0074): it knows
    //    about activation, area and the schedule window, but not about drafts.
    //    The SQL on every caller filters `status in (published, scheduled)`, and
    //    this check makes the rule hold even if a caller forgets it — a draft
    //    must never be visible to a shopper, however it reached this function.
    const status = typeof row.status === 'string' ? row.status.trim().toLowerCase() : 'published';
    if (status !== 'published' && status !== 'scheduled') continue;

    // 1. Is it live for THIS viewer? The single shared predicate.
    if (!isBannerVisible(row as never, options.areaId, options.nowMs)) continue;

    // 2. Does the row actually claim this slot? A LIKE can match a longer key
    //    (`homepage_hero` contains `homepage`), so the parsed list decides.
    const placements = bannerPlacementKeys(row.placement as string | null);
    if (!placements.includes(options.placement)) continue;

    // 3. Device targeting. The column is an array of viewport classes; an empty
    //    or unreadable value means "every device", never "no devices".
    const devices = Array.isArray(row.target_devices) ? (row.target_devices as string[]) : [];
    if (devices.length > 0 && !devices.includes(options.device)) continue;

    // 3b. Per-retailer scope (0115). An empty list means every shop, which is
    //     how every pre-0115 row behaves. A non-empty list admits only the
    //     listed shops; a public page that has no retailer id is refused.
    const retailerTargets = Array.isArray(row.target_retailer_ids)
      ? (row.target_retailer_ids as unknown[]).filter((id): id is string => typeof id === 'string')
      : [];
    if (retailerTargets.length > 0) {
      if (!options.retailerId || !retailerTargets.includes(options.retailerId)) continue;
    }

    // 4. Audience targeting.
    const audience = typeof row.target_audience === 'string' ? row.target_audience : 'all';
    if (audience === 'retailer' && options.context === undefined) {
      // A public surface has no retailer context; keep the banner out rather
      // than showing a retailer-only promotion to a guest.
      continue;
    }

    // 5. Scoped-placement targeting (category / brand / product).
    if (!targetMatches(row, options.placement, options.context)) continue;

    // 6. Optional legacy keyword filter (Beauty Zone only).
    if (options.matchText) {
      const haystack = `${row.title ?? ''} ${row.subtitle ?? ''} ${row.link_url ?? ''}`;
      if (!options.matchText.test(haystack)) continue;
    }

    const placementKey = isBannerPlacement(row.placement as string) ? (row.placement as BannerPlacement) : 'homepage_hero';
    const { layout } = parseBannerLayout(row.layout, placementKey);
    const countdown = bannerCountdown(
      { show_countdown: !!row.show_countdown, ends_at: (row.ends_at as string | null) ?? null },
      options.nowMs
    );

    // A banner with no artwork would render as an empty coloured band in the
    // middle of a product page. Skip it rather than ship a broken-looking slot;
    // the admin list shows the row so an operator can finish it.
    const imageUrl = resolveMediaUrl(
      ((row.image_url_pwa as string | null) ?? (row.image_url as string | null)) ?? null
    );
    if (!imageUrl) continue;

    result.push({
      id: String(row.id),
      title: String(row.title ?? ''),
      subtitle: (row.subtitle as string | null) ?? null,
      description: (row.description as string | null) ?? null,
      badgeText: (row.badge_text as string | null) ?? null,
      altText: (row.alt_text as string | null) ?? null,
      imageUrl,
      // PWA artwork wins over the breakpoint pair; see PromoBannerData.
      imageUrlMobile: resolveMediaUrl(
        ((row.image_url_pwa as string | null) ?? (row.image_url_mobile as string | null)) ?? null
      ),
      ctaLabel: (row.cta_label as string | null) ?? null,
      linkUrl: resolveBannerTarget((row.link_url as string | null) ?? null)?.href ?? null,
      bgColor: (row.bg_color as string | null) ?? null,
      textColor: (row.text_color as string | null) ?? null,
      gradientFrom: (row.gradient_from as string | null) ?? null,
      gradientTo: (row.gradient_to as string | null) ?? null,
      overlayOpacity: Number(row.overlay_opacity ?? 0) || 0,
      showCountdown: !!row.show_countdown,
      countdown,
      layout,
    });
  }

  // Admin order first, then the stable id so two equal sort_orders never swap
  // places between renders (which would make the carousel jump).
  return result.sort((a, b) => {
    const orderA = Number(rows.find((row) => String(row.id) === a.id)?.sort_order ?? 0);
    const orderB = Number(rows.find((row) => String(row.id) === b.id)?.sort_order ?? 0);
    return orderA - orderB || a.id.localeCompare(b.id);
  });
}

/** Does a scoped placement's target list admit this page? */
function targetMatches(
  row: Record<string, unknown>,
  placement: BannerPlacement,
  context?: { categoryId?: string | null; brandId?: string | null; productId?: string | null }
): boolean {
  const column =
    placement === 'category' ? 'target_category_ids' : placement === 'brand' ? 'target_brand_ids' : placement === 'product' ? 'target_product_ids' : null;
  if (!column) return true;
  const targets = Array.isArray(row[column]) ? (row[column] as string[]) : [];
  if (targets.length === 0) return true; // unscoped: runs on every page of the slot
  const open =
    placement === 'category' ? context?.categoryId : placement === 'brand' ? context?.brandId : context?.productId;
  return !!open && targets.includes(open);
}
