/**
 * Catalogue shaping for the mobile API (`/api/mobile/v1/catalog`, `/home`).
 *
 * This module is deliberately ISOMORPHIC and SECRET-FREE — it reads no
 * environment, opens no client and runs no query. It does exactly two things:
 *
 *   1. turns an untrusted query string into a validated filter object, and
 *   2. turns the rows the EXISTING retailer services already produce into the
 *      wire shape the Android app consumes.
 *
 * Every number the app displays is produced here, on the server:
 *   - money crosses the boundary as INTEGER PAISE (`toPaise`), never a float;
 *   - availability is the two-state customer vocabulary from
 *     `get_retailer_pack_availability` (`in_stock` / `out_of_stock`) plus the
 *     internal `unknown` fallback. Exact stock counts are never mapped;
 *   - pack size, MOQ and selling tiers come from the priced card the pricing
 *     engine returned, so the app cannot be handed a price that checkout would
 *     disagree with.
 *
 * No business rule lives here. Pricing, overrides, tier resolution and stock
 * status all come from `lib/retailer/*`; this file only re-labels them.
 *
 * Contract: docs/NATIVE_ANDROID_API_CONTRACT.md §2.3.
 */

import {
  parseCatalogSort,
  parseOptionalNumber,
  sanitizeSearchTerm,
  type CatalogSort,
} from '@/lib/retailer/catalog-params';
import { normalizeAvailabilityState } from '@/lib/retailer/availability';
import { toPaise } from '@/lib/retailer/case-pricing';
import { resolveMediaUrl } from '@/lib/media/refs';
import { isBannerVisible, resolveBannerTarget } from '@/lib/retailer/banner-target';
import { parseBannerLayout } from '@/lib/storefront/banner-design';
import { bannerPlacementKeys } from '@/lib/storefront/banner-eligibility';
import { isBannerPlacement } from '@/lib/storefront/banner-placements';
import { bannerCountdown } from '@/lib/storefront/banner-schedule';
import type { PricedCatalogCard } from '@/lib/retailer/catalog';

/** The only availability values the customer-facing API may emit. */
export const MOBILE_AVAILABILITY = ['in_stock', 'out_of_stock', 'unknown'] as const;
export type MobileAvailability = (typeof MOBILE_AVAILABILITY)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidLike(value: string): boolean {
  return UUID_RE.test(value.trim());
}

/**
 * Catalogue filters for one mobile list request.
 *
 * Structurally identical to `lib/retailer/catalog-batches`' `CatalogFilters`
 * (the web catalogue's own filter object) so the same service answers both
 * surfaces and the two can never drift on what a filter means.
 */
export interface MobileCatalogFilters {
  q: string;
  categoryId: string;
  brandId: string;
  sort: CatalogSort;
  minPrice: number | null;
  maxPrice: number | null;
  minDiscount: number | null;
  maxMoq: number | null;
  onlyFavorites: boolean;
  onlyNew: boolean;
  onlyOffers: boolean;
  onlyInStock: boolean;
}

export type ParsedCatalogQuery =
  | { ok: true; filters: MobileCatalogFilters }
  | { ok: false; field: string };

/**
 * The unfiltered catalogue: the default sort with no constraint active.
 *
 * Used by `/home`, whose discovery rail is simply the first batch of the real
 * catalogue — not a separately curated, and therefore separately stale, list.
 */
export const DEFAULT_MOBILE_CATALOG_FILTERS: MobileCatalogFilters = {
  q: '',
  categoryId: '',
  brandId: '',
  sort: 'recommended',
  minPrice: null,
  maxPrice: null,
  minDiscount: null,
  maxMoq: null,
  onlyFavorites: false,
  onlyNew: false,
  onlyOffers: false,
  onlyInStock: false,
};

/** Reject a min above max rather than silently returning an empty catalogue. */
function priceRange(minPrice: number | null, maxPrice: number | null): string | null {
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) return 'minPrice';
  return null;
}

/**
 * Parse + validate the catalogue query string.
 *
 * Identity is never read here: there is no `retailerId`, `areaId` or `role`
 * parameter, and a caller that sends one gets nothing — those come from the
 * verified bearer token in `requireMobileSession`.
 *
 * Unknown `sort` values fall back to `recommended` (the web's own behaviour via
 * `parseCatalogSort`) instead of erroring, so an older app asking for a sort a
 * newer server renamed still gets a real list.
 */
export function parseCatalogQuery(url: URL | string): ParsedCatalogQuery {
  const search = new URL(typeof url === 'string' ? url : url.toString()).searchParams;

  const categoryId = search.get('categoryId')?.trim() ?? '';
  if (categoryId !== '' && !isUuidLike(categoryId)) return { ok: false, field: 'categoryId' };

  const brandId = search.get('brandId')?.trim() ?? '';
  if (brandId !== '' && !isUuidLike(brandId)) return { ok: false, field: 'brandId' };

  const minPrice = parseOptionalNumber(search.get('minPrice') ?? undefined);
  const maxPrice = parseOptionalNumber(search.get('maxPrice') ?? undefined);
  if (minPrice !== null && minPrice < 0) return { ok: false, field: 'minPrice' };
  if (maxPrice !== null && maxPrice < 0) return { ok: false, field: 'maxPrice' };
  const rangeError = priceRange(minPrice, maxPrice);
  if (rangeError) return { ok: false, field: rangeError };

  return {
    ok: true,
    filters: {
      q: sanitizeSearchTerm(search.get('q') ?? ''),
      categoryId,
      brandId,
      sort: parseCatalogSort(search.get('sort') ?? undefined),
      minPrice,
      maxPrice,
      minDiscount: parseOptionalNumber(search.get('discount') ?? undefined),
      maxMoq: parseOptionalNumber(search.get('maxMoq') ?? undefined),
      onlyFavorites: search.get('fav') === '1',
      onlyNew: search.get('new') === '1',
      onlyOffers: search.get('offers') === '1',
      onlyInStock: search.get('inStock') === '1',
    },
  };
}

// ---------------------------------------------------------------------------
// Wire shapes
// ---------------------------------------------------------------------------

/** One selling tier of a pack, in paise. Bounds are in PIECES. */
export interface MobilePriceTier {
  minQuantity: number;
  maxQuantity: number | null;
  pricePerPiecePaise: number;
}

/**
 * The variant the card is priced at.
 *
 * `null` on the parent object means the product has no active pack — it is
 * listed so the catalogue is complete, but carries no price, no MOQ and no
 * availability, and the app must not offer to order it.
 */
export interface MobileCatalogPack {
  packId: string;
  /** Pack size as the retailer knows it (`500g`, `5L Jar`, …). */
  packName: string | null;
  unitsPerCase: number | null;
  /** Minimum order quantity in pieces, exactly as the pricing engine saw it. */
  moq: number | null;
  /** GST-inclusive per-piece rate at the pack's MOQ. Server-computed. */
  unitPricePaise: number | null;
  /** Printed MRP, when the pack has one. Server-computed. */
  mrpPaise: number | null;
  /** Case price implied by the resolved pack price. Display only. */
  derivedCasePricePaise: number | null;
  /** The active slab table, so the app can show "N+ pcs se ₹X/pc" truthfully. */
  tiers: MobilePriceTier[];
  availability: MobileAvailability;
}

export interface MobileCatalogProduct {
  id: string;
  name: string;
  brandName: string | null;
  /** Resolved public URL, or null when the stored value is not renderable. */
  imageUrl: string | null;
  isNewLaunch: boolean;
  categoryId: string | null;
  brandId: string | null;
  createdAt: string;
  hasOffer: boolean;
  isFavorite: boolean;
  pack: MobileCatalogPack | null;
}

function mobileTiers(card: PricedCatalogCard): MobilePriceTier[] {
  const tiers = card.piecePricing?.tiers ?? [];
  return tiers.map((tier) => ({
    minQuantity: tier.min_quantity,
    maxQuantity: tier.max_quantity,
    pricePerPiecePaise: toPaise(tier.price_per_piece),
  }));
}

function mobilePack(card: PricedCatalogCard): MobileCatalogPack | null {
  const packId = card.defaultPackId;
  if (!packId) return null;

  const unitsPerCase = card.piecePricing?.unitsPerCase ?? null;
  const derivedPiecePrice = card.piecePricing?.derivedPiecePrice ?? null;

  return {
    packId,
    packName: card.packName ?? null,
    unitsPerCase,
    moq: card.moq ?? null,
    // `fromPrice === null` means the pricing engine could not resolve a rate
    // (pricing unavailable, or no selling price configured). It is reported as
    // null, never as zero: a zero price would look like "free" on the device.
    unitPricePaise: card.fromPrice === null ? null : toPaise(card.fromPrice),
    mrpPaise: card.mrp == null ? null : toPaise(card.mrp),
    derivedCasePricePaise:
      derivedPiecePrice === null || unitsPerCase === null
        ? null
        : toPaise(derivedPiecePrice) * unitsPerCase,
    tiers: mobileTiers(card),
    availability: normalizeAvailabilityState(card.availability),
  };
}

/** One catalogue card, exactly as the Android list renders it. */
export function toMobileCatalogProduct(card: PricedCatalogCard): MobileCatalogProduct {
  return {
    id: card.id,
    name: card.name,
    brandName: card.brandName ?? null,
    imageUrl: resolveMediaUrl(card.imageUrl),
    isNewLaunch: card.isNewLaunch,
    categoryId: card.categoryId,
    brandId: card.brandId,
    createdAt: card.createdAt,
    hasOffer: card.hasOffer ?? false,
    isFavorite: card.isFavorite ?? false,
    pack: mobilePack(card),
  };
}

export function toMobileCatalogProducts(cards: PricedCatalogCard[]): MobileCatalogProduct[] {
  return cards.map(toMobileCatalogProduct);
}

// ---------------------------------------------------------------------------
// Categories / brands
// ---------------------------------------------------------------------------

/**
 * The columns the taxonomy read selects.
 *
 * Deliberately PLAIN columns: no `products(count)` aggregate embed. Counting
 * through an aggregate is a second, optional PostgREST capability
 * (`db-aggregates-enabled`), and when it is unavailable the *whole* query fails
 * — which would take the category list down with it, not just its counts. The
 * taxonomy is read the same way the catalogue's own filter scope reads it
 * (`loadTaxonomyRows`), i.e. through the one query shape this API has already
 * proven against the caller's RLS, and the counts are derived separately.
 */
export interface MobileCategoryRow {
  id: string;
  name: string;
  image_url: string | null;
  parent_id: string | null;
}

export interface MobileCatalogCategory {
  id: string;
  name: string;
  imageUrl: string | null;
  parentName: string | null;
  /** Active products in the category and its active children; null = unknown. */
  productCount: number | null;
}

/**
 * Parent categories with their rolled-up active product count.
 *
 * Mirrors `homeCategories` in `lib/retailer/home-data.ts` — the same scope
 * (parent + its active immediate children) and the same honesty rule: a count
 * the server could not read completely is `null`, never an invented zero. A
 * category that genuinely has no active products is a real `0` (the scan
 * completed, so the absence of a row IS the answer).
 *
 * A flat taxonomy (no parent rows at all) is listed in full rather than
 * silently emptied.
 */
export function toMobileCategories(
  rows: MobileCategoryRow[],
  counts: ReadonlyMap<string, number> | null
): MobileCatalogCategory[] {
  const parents = rows.filter((row) => !row.parent_id);
  const shown = parents.length > 0 ? parents : rows;

  return shown.map((row) => {
    const scope = rows.filter((candidate) => candidate.id === row.id || candidate.parent_id === row.id);
    return {
      id: row.id,
      name: row.name,
      imageUrl: resolveMediaUrl(row.image_url),
      parentName: null,
      productCount: counts === null
        ? null
        : scope.reduce((sum, candidate) => sum + (counts.get(candidate.id) ?? 0), 0),
    };
  });
}

export interface MobileBrandRow {
  id: string;
  name: string;
  logo_url: string | null;
  /** Presentation columns (0114). Absent until the migration is applied. */
  cover_url?: string | null;
  description?: string | null;
  is_featured?: boolean | null;
  display_order?: number | null;
  promo_headline?: string | null;
  promo_body?: string | null;
  promo_cta_label?: string | null;
  promo_link_url?: string | null;
}

export interface MobileCatalogBrand {
  id: string;
  name: string;
  logoUrl: string | null;
  productCount: number | null;
  /** Brand page cover artwork, uploaded by a Super Admin. */
  coverUrl?: string | null;
  description?: string | null;
  /** The Super Admin's own flag — never a computed popularity score. */
  isFeatured?: boolean;
  /** Ordering the brand rails use. */
  displayOrder?: number;
  promoHeadline?: string | null;
  promoBody?: string | null;
  promoCtaLabel?: string | null;
  promoLinkUrl?: string | null;
}

export function toMobileBrands(
  rows: MobileBrandRow[],
  counts: ReadonlyMap<string, number> | null
): MobileCatalogBrand[] {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    logoUrl: resolveMediaUrl(row.logo_url),
    productCount: counts === null ? null : counts.get(row.id) ?? 0,
    // Optional keys: the native client's DTO treats them as nullable with
    // defaults, so an older project (no 0114) still deserialises.
    coverUrl: resolveMediaUrl(row.cover_url ?? null),
    description: row.description ?? null,
    isFeatured: !!row.is_featured,
    displayOrder: row.display_order ?? 0,
    promoHeadline: row.promo_headline ?? null,
    promoBody: row.promo_body ?? null,
    promoCtaLabel: row.promo_cta_label ?? null,
    promoLinkUrl: row.promo_link_url ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Banners
// ---------------------------------------------------------------------------

/** The `banners` row, narrowed to the columns the storefront uses. */
export interface MobileBannerRow {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string;
  cta_label: string | null;
  link_url: string | null;
  is_active: boolean;
  area_id: string | null;
  starts_at: string | null;
  ends_at: string | null;
  /** Studio columns (0114). Absent until the migration is applied. */
  image_url_mobile?: string | null;
  description?: string | null;
  badge_text?: string | null;
  alt_text?: string | null;
  placement?: string | null;
  overlay_opacity?: number | null;
  bg_color?: string | null;
  text_color?: string | null;
  gradient_from?: string | null;
  gradient_to?: string | null;
  show_countdown?: boolean | null;
  layout?: unknown;
  /** Studio targeting (0114). Absent on rows written before the studio. */
  target_devices?: string[] | null;
  target_audience?: string | null;
  /** Per-retailer scope (0115). An empty array means every retailer. */
  target_retailer_ids?: string[] | null;
  /** Android-specific artwork (0115). Null falls back to the mobile rendition. */
  image_url_android?: string | null;
  /** PWA-specific artwork (0115). The web renderer prefers it over `image_url`. */
  image_url_pwa?: string | null;
}

export interface MobileBanner {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  ctaLabel: string | null;
  /** Safe navigation target, or null when the stored link is not navigable. */
  linkUrl: string | null;
  /** 4:3 mobile rendition; the desktop artwork is the fallback. */
  imageUrlMobile?: string | null;
  description?: string | null;
  badgeText?: string | null;
  /** Accessible label; defaults to the title on the client. */
  altText?: string | null;
  /** Which slot this banner fills, so the app can pick its own layout. */
  placement?: string;
  /** 0–100. The app draws its own scrim at this opacity. */
  overlayOpacity?: number;
  bgColor?: string | null;
  textColor?: string | null;
  gradientFrom?: string | null;
  gradientTo?: string | null;
  /** Countdown target in epoch milliseconds, or null when none is shown. */
  countdownEndsAtMs?: number | null;
  /** Parsed design controls, already validated server-side. */
  focalX?: number;
  focalY?: number;
  zoom?: number;
  desktopAspect?: number;
  mobileAspect?: number;
  radiusPx?: number;
  textAlign?: string;
  ctaShape?: string;
  ctaBg?: string | null;
}

/**
 * Eligible banners, in the admin's own order.
 *
 * Visibility is decided by the SAME function the web storefront uses
 * (`isBannerVisible`: active + area targeting + the IST schedule window) and
 * the link is passed through `resolveBannerTarget`, which only ever yields a
 * rooted app route or an http(s) URL — a `javascript:` value becomes `null`.
 *
 * An empty array is a legitimate answer: the app then shows its own fallback
 * rather than a fabricated promotion.
 *
 * PLACEMENT AND DEVICE STILL APPLY. This payload feeds the Android HOME
 * carousel, so a banner an operator scoped to a product page, or restricted to
 * desktop, or aimed at guests, must not appear there. Before this filter the
 * app showed every eligible row — which meant a desktop-only promotion rendered
 * on a phone and a product-page banner appeared on the home screen.
 *
 * The home slots are `app_home`, `homepage_hero` and `homepage_secondary`: the
 * two web hero slots are included because a banner created before the app slot
 * existed is still meant for "the top of the shop", and excluding them would
 * empty the app's carousel overnight.
 */
const MOBILE_HOME_PLACEMENTS = ['app_home', 'homepage_hero', 'homepage_secondary'] as const;

export function toMobileBanners(
  rows: MobileBannerRow[],
  areaId: string | null,
  nowMs: number,
  siteUrl?: string | null,
  /**
   * The calling app's retailer id. Omit it and a banner scoped to specific
   * retailers is refused — the safe direction: an unidentified caller must not
   * be shown a shop's private offer.
   */
  retailerId?: string | null
): MobileBanner[] {
  return rows
    .filter((banner) => isBannerVisible(banner, areaId, nowMs))
    .filter((banner) => {
      // Placement: the row must claim a home slot. `bannerPlacementKeys` splits
      // the comma-separated column and defaults a blank value to the hero.
      const slots = bannerPlacementKeys(banner.placement);
      if (!slots.some((slot) => (MOBILE_HOME_PLACEMENTS as readonly string[]).includes(slot))) return false;

      // Device: an empty/unreadable list means "every device".
      const devices = Array.isArray(banner.target_devices) ? banner.target_devices : [];
      if (devices.length > 0 && !devices.includes('android')) return false;

      // Audience: the app always has a retailer session, so a retailer-only
      // banner is fine and a guest-only one must not show.
      if ((banner.target_audience ?? 'all') === 'guest') return false;

      // Per-retailer scope: an empty list means every shop; a non-empty one
      // admits only those shops and refuses an unidentified caller.
      const retailerTargets = Array.isArray(banner.target_retailer_ids)
        ? banner.target_retailer_ids.filter((id): id is string => typeof id === 'string')
        : [];
      if (retailerTargets.length > 0 && (!retailerId || !retailerTargets.includes(retailerId))) return false;

      return true;
    })
    .map((banner) => {
      // The SAME parser the web renderer uses. A corrupt `layout` therefore
      // degrades to the documented 3:1 hero on the app too, instead of throwing
      // inside the Kotlin decoder.
      const { layout } = parseBannerLayout(banner.layout, isBannerPlacement(banner.placement) ? banner.placement : 'homepage_hero');
      const countdown = bannerCountdown({ show_countdown: !!banner.show_countdown, ends_at: banner.ends_at }, nowMs);
      return {
        id: banner.id,
        title: banner.title,
        subtitle: banner.subtitle ?? null,
        imageUrl: resolveMediaUrl(banner.image_url),
        ctaLabel: banner.cta_label ?? null,
        linkUrl: resolveBannerTarget(banner.link_url, siteUrl)?.href ?? null,
        // The native app's own rendition wins, then the mobile rendition, then
        // the desktop image. This mirrors `studio-banner.tsx` on the PWA, so the
        // two clients make the same choice from the same columns.
        imageUrlMobile: resolveMediaUrl(banner.image_url_android ?? banner.image_url_mobile ?? null),
        description: banner.description ?? null,
        badgeText: banner.badge_text ?? null,
        altText: banner.alt_text ?? null,
        placement: isBannerPlacement(banner.placement) ? banner.placement : 'homepage_hero',
        overlayOpacity: Math.max(0, Math.min(100, Number(banner.overlay_opacity ?? 0) || 0)),
        bgColor: banner.bg_color ?? null,
        textColor: banner.text_color ?? null,
        gradientFrom: banner.gradient_from ?? null,
        gradientTo: banner.gradient_to ?? null,
        countdownEndsAtMs: countdown ? Date.parse(countdown.endsAt) : null,
        focalX: layout.focalX,
        focalY: layout.focalY,
        zoom: layout.zoom,
        desktopAspect: layout.desktopAspect,
        mobileAspect: layout.mobileAspect,
        radiusPx: layout.radiusPx,
        textAlign: layout.textAlign,
        ctaShape: layout.ctaShape,
        ctaBg: layout.ctaBg,
      };
    });
}

// ---------------------------------------------------------------------------
// Home offers (schemes)
// ---------------------------------------------------------------------------

/**
 * The `schemes` row, narrowed to the columns the storefront's home shows.
 *
 * The mobile `/schemes` endpoint already answers these rows; the home payload
 * carries the SAME shape so a retailer sees one offers list, not two that could
 * disagree. `endsAt` is what makes an offer a deadline rather than a label.
 */
export interface MobileSchemeRow {
  id: string;
  name: string;
  description: string | null;
  is_festival: boolean;
  starts_at: string;
  ends_at: string;
}

export interface MobileHomeScheme {
  id: string;
  name: string;
  description: string | null;
  isFestival: boolean;
  startsAt: string;
  endsAt: string;
}

/**
 * Active, in-window schemes in wire shape — the web home's own mapping.
 *
 * The window itself is applied by the QUERY (`is_active` + `starts_at <= now` +
 * `ends_at >= now`), exactly as `lib/retailer/home-data.ts` and the mobile
 * `/schemes` route do it, so there is one scheduler and not three.
 */
export function toMobileHomeSchemes(rows: MobileSchemeRow[]): MobileHomeScheme[] {
  return rows.map((scheme) => ({
    id: scheme.id,
    name: scheme.name,
    description: scheme.description ?? null,
    isFestival: scheme.is_festival,
    startsAt: scheme.starts_at,
    endsAt: scheme.ends_at,
  }));
}
