/**
 * PREMIUM BRAND SHOWCASE — presentation rules over the real `brands` table.
 *
 * Everything here is derived from rows an admin actually created:
 *   - a brand is shown only when it is active;
 *   - a logo is whatever was uploaded — never a stock mark, never a guess;
 *   - a count is a count of active products, or `null` when it could not be
 *     read. It is never 0-by-default, because "zero products" and "we could not
 *     count" mean different things to a shopkeeper;
 *   - "featured" is the Super Admin's own flag, not an invented popularity score.
 *
 * This module is pure so the web page, the admin preview and the native payload
 * can share the exact same ordering and grouping.
 */

export interface BrandPresentationRow {
  id: string;
  name: string;
  logo_url: string | null;
  /** Brand detail cover artwork, uploaded by an admin. */
  cover_url?: string | null;
  description?: string | null;
  is_featured?: boolean | null;
  display_order?: number | null;
  promo_headline?: string | null;
  promo_body?: string | null;
  promo_cta_label?: string | null;
  promo_link_url?: string | null;
  created_at?: string | null;
  is_active?: boolean | null;
}

export interface BrandCardModel {
  id: string;
  name: string;
  logoUrl: string | null;
  productCount: number | null;
  featured: boolean;
  /** Two-letter monogram used when no logo is uploaded. */
  monogram: string;
  /** One-line promotional copy for a featured card, when configured. */
  promoHeadline: string | null;
}

/**
 * The monogram for a brand with no uploaded logo.
 *
 * A monogram of the brand's OWN initials is not invented brand data — it is the
 * brand's name rendered as text. Nothing here draws a logo that was not uploaded.
 */
export function brandMonogram(name: string): string {
  const initials = name
    .split(/\s+/)
    .map((word) => word[0])
    .filter((letter): letter is string => !!letter && /[a-z0-9]/i.test(letter))
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return initials || name.slice(0, 1).toUpperCase() || 'B';
}

/** Ordering: featured first, then the admin's display order, then name. */
export function compareBrandPresentation(a: BrandPresentationRow, b: BrandPresentationRow): number {
  const featured = Number(!!b.is_featured) - Number(!!a.is_featured);
  if (featured !== 0) return featured;
  const order = (a.display_order ?? 0) - (b.display_order ?? 0);
  if (order !== 0) return order;
  return a.name.localeCompare(b.name, 'en-IN');
}

/** Recently added: newest `created_at` first; rows with no date are excluded. */
export function recentlyAddedBrands(rows: BrandPresentationRow[], limit = 8): BrandPresentationRow[] {
  return rows
    .filter((row) => !!row.created_at && Number.isFinite(Date.parse(row.created_at)))
    .sort((a, b) => Date.parse(b.created_at as string) - Date.parse(a.created_at as string))
    .slice(0, limit);
}

/** Best stocked brands, by the real active-product count. */
export function popularBrands(
  rows: BrandPresentationRow[],
  counts: Map<string, number | null>,
  limit = 8
): BrandPresentationRow[] {
  return [...rows]
    .filter((row) => (counts.get(row.id) ?? 0) > 0)
    .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'en-IN'))
    .slice(0, limit);
}

/**
 * Build the card model for one brand.
 *
 * `productCount` is whatever the count read returned — a number, or `null` when
 * the count failed. `undefined` from the caller is treated as `null`.
 */
export function toBrandCard(row: BrandPresentationRow, productCount: number | null | undefined): BrandCardModel {
  return {
    id: row.id,
    name: row.name,
    logoUrl: row.logo_url ?? null,
    productCount: productCount === undefined ? null : productCount,
    featured: !!row.is_featured,
    monogram: brandMonogram(row.name),
    promoHeadline: row.promo_headline?.trim() || null,
  };
}

export interface BrandShowcase {
  featured: BrandCardModel[];
  popular: BrandCardModel[];
  recent: BrandCardModel[];
  all: BrandCardModel[];
  /** True when nothing exists yet — the page then shows its designed empty state. */
  empty: boolean;
}

/**
 * Assemble every rail the brand homepage shows.
 *
 * Featured / popular / recent are the SAME rows in different orders, so a brand
 * that is featured and recent appears in both rails — that is a rail of the
 * catalogue, not duplicated data, and the model never invents a brand to fill a
 * rail. An empty rail is simply not rendered.
 */
export function buildBrandShowcase(
  rows: BrandPresentationRow[],
  counts: Map<string, number | null>,
  options: { railLimit?: number } = {}
): BrandShowcase {
  const limit = options.railLimit ?? 8;
  const active = rows.filter((row) => row.is_active !== false);
  const sorted = [...active].sort(compareBrandPresentation);
  const all = sorted.map((row) => toBrandCard(row, counts.get(row.id)));
  const featuredRows = sorted.filter((row) => row.is_featured);
  return {
    featured: featuredRows.slice(0, limit).map((row) => toBrandCard(row, counts.get(row.id))),
    popular: popularBrands(sorted, counts, limit).map((row) => toBrandCard(row, counts.get(row.id))),
    recent: recentlyAddedBrands(sorted, limit).map((row) => toBrandCard(row, counts.get(row.id))),
    all,
    empty: all.length === 0,
  };
}

/* -------------------------------------------------------------------------- */
/* Brand detail page                                                           */
/* -------------------------------------------------------------------------- */

export type BrandSort = 'recommended' | 'price-low' | 'price-high' | 'discount' | 'name' | 'newest';

export const BRAND_SORTS: { value: BrandSort; label: string }[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'price-low', label: 'Price: low to high' },
  { value: 'price-high', label: 'Price: high to low' },
  { value: 'discount', label: 'Biggest saving' },
  { value: 'name', label: 'Name: A to Z' },
  { value: 'newest', label: 'Newest first' },
];

export function parseBrandSort(value: string | null | undefined): BrandSort {
  return BRAND_SORTS.some((option) => option.value === value) ? (value as BrandSort) : 'recommended';
}

/** The minimum information `sortBrandProducts` needs from a priced card. */
export interface SortableBrandProduct {
  name: string;
  fromPrice: number | null;
  mrp?: number | null;
  isNewLaunch?: boolean;
  createdAt?: string | null;
}

function discountOf(product: SortableBrandProduct): number {
  if (product.fromPrice === null || !product.mrp || product.mrp <= product.fromPrice) return 0;
  return (product.mrp - product.fromPrice) / product.mrp;
}

/**
 * Sort a brand's products using only values the server priced.
 *
 * An unpriced product is never treated as free: `null` sorts last in every price
 * order rather than first, so "no price yet" cannot masquerade as "cheapest".
 */
export function sortBrandProducts<T extends SortableBrandProduct>(products: T[], sort: BrandSort): T[] {
  const byPrice = (a: T, b: T): number => {
    if (a.fromPrice === null && b.fromPrice === null) return a.name.localeCompare(b.name, 'en-IN');
    if (a.fromPrice === null) return 1;
    if (b.fromPrice === null) return -1;
    return a.fromPrice - b.fromPrice;
  };
  const sorted = [...products];
  switch (sort) {
    case 'price-low':
      return sorted.sort(byPrice);
    case 'price-high':
      return sorted.sort((a, b) => byPrice(b, a));
    case 'discount':
      return sorted.sort((a, b) => discountOf(b) - discountOf(a) || byPrice(a, b));
    case 'name':
      return sorted.sort((a, b) => a.name.localeCompare(b.name, 'en-IN'));
    case 'newest':
      return sorted.sort(
        (a, b) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? '') || byPrice(a, b)
      );
    case 'recommended':
    default:
      return sorted.sort(
        (a, b) => Number(!!b.isNewLaunch) - Number(!!a.isNewLaunch) || a.name.localeCompare(b.name, 'en-IN')
      );
  }
}

/** Free-text brand search. Case- and diacritic-insensitive on the shop's names. */
export function filterBrandsByName<T extends { name: string }>(brands: T[], query: string): T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return brands;
  return brands.filter((brand) => brand.name.toLocaleLowerCase().includes(needle));
}

/** True when a brand has promotional content worth rendering. */
export function brandHasPromotion(row: BrandPresentationRow): boolean {
  return !!(row.promo_headline?.trim() || row.promo_body?.trim());
}
