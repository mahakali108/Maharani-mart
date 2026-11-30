import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BadgeCheck, ChevronLeft, ChevronRight, Package, Tag } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getRetailerShoppingContext } from '@/lib/retailer/shopping-context';
import { ProductCard } from '@/components/retailer/product-card';
import { StoredImage } from '@/components/media/stored-image';
import { BrandProductToolbar } from '@/components/retailer/brand-product-toolbar';
import { BannerSlot } from '@/components/retailer/banner-slot';
import { loadPlacementBanners } from '@/lib/retailer/placement-banners';
import { loadBrandProducts } from '@/lib/retailer/brand-detail';
import { brandMonogram, parseBrandSort, sortBrandProducts } from '@/lib/retailer/brand-showcase';
import { resolveBannerTarget } from '@/lib/retailer/banner-target';
import {
  InfiniteScrollProvider,
  InfiniteScrollRows,
  InfiniteScrollStatus,
  type InfiniteScrollBatch,
} from '@/components/ui/infinite-scroll';
import { readCursor } from '@/lib/infinite-scroll/keyset';

/**
 * Brand detail page.
 *
 * Header = the brand's OWN identity: uploaded logo, cover artwork, description
 * and the promotional copy a Super Admin configured. Nothing is invented — an
 * empty cover falls back to a quiet lavender band, an empty logo to the brand's
 * initials, and the promotion block is not rendered at all.
 *
 * Sorting is a `?sort=` link, not client state: the first batch is ordered on the
 * server and the loaded pages are re-ordered with the same comparator, so the
 * order never changes halfway down the page.
 */
export default async function RetailerBrandDetailPage({
  params: paramsPromise,
  searchParams: searchParamsPromise,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  const [params, searchParams] = await Promise.all([paramsPromise, searchParamsPromise]);
  const { user, retailer } = await getRetailerShoppingContext();
  const supabase = await createClient();
  const canResolvePrices = !!retailer;
  const sort = parseBrandSort(searchParams.sort);
  const data = await loadBrandProducts(
    supabase,
    user.id,
    retailer?.area_id ?? null,
    params.id,
    null,
    canResolvePrices
  );
  // `errors.brand` is a failed read, not a missing brand: 404 here told the
  // customer the brand had been removed.
  if (data.errors.brand) {
    throw new Error('This brand could not be loaded. Please try again.');
  }
  if (!data.brand) notFound();

  const brand = data.brand;
  const products = sortBrandProducts(data.products, sort);
  const promoHref = resolveBannerTarget(brand.promo_link_url ?? null);
  const hasPromotion = !!(brand.promo_headline?.trim() || brand.promo_body?.trim());

  /** Server Action for the batches after the first; the brand id is captured. */
  async function loadMoreBrandProducts(cursor: string | null): Promise<InfiniteScrollBatch> {
    'use server';
    const context = await getRetailerShoppingContext();
    const batch = await loadBrandProducts(
      await createClient(),
      context.user.id,
      context.retailer?.area_id ?? null,
      params.id,
      readCursor(cursor),
      !!context.retailer
    );
    return {
      rows: batch.products.map((product) => <ProductCard key={product.id} {...product} />),
      nextCursor: batch.nextCursor,
    };
  }

  // The `brand` slot: a promotion scoped to this brand, or an unscoped one that
  // runs on every brand page. Loaded after the brand is known so the scoped
  // target list can be honoured.
  const brandBanners = await loadPlacementBanners(supabase, {
    placement: 'brand',
    areaId: retailer?.area_id ?? null,
    retailerId: user.id,
    context: { brandId: brand.id },
  });

  return (
    <div className="space-y-5 pb-24 sm:space-y-7 lg:pb-0">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 sm:text-xs" aria-label="Breadcrumb">
        <Link href="/retailer/home" className="hover:text-primary-600">Home</Link>
        <ChevronRight className="h-3 w-3" aria-hidden="true" />
        <Link href="/retailer/brands" className="hover:text-primary-600">Brands</Link>
        <ChevronRight className="h-3 w-3" aria-hidden="true" />
        <span className="truncate text-slate-800">{brand.name}</span>
      </div>

      {/* The `brand` slot: a promotion scoped to this brand, or an unscoped one
          that runs on every brand page. Renders nothing when unfilled. */}
      {brandBanners.length > 0 ? (
        <BannerSlot
          banners={brandBanners.map((banner) => ({ ...banner, placement: 'brand' }))}
          className="overflow-hidden rounded-2xl"
        />
      ) : null}

      <Link
        href="/retailer/brands"
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-xs font-bold text-primary-700 transition hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> All brands
      </Link>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {/* Cover: the uploaded artwork, or a quiet brand band when none exists. */}
        <div className="relative h-32 w-full overflow-hidden bg-gradient-to-br from-lavender-100 via-lavender-50 to-ivory-50 sm:h-44">
          {brand.cover_url ? (
            <StoredImage
              src={brand.cover_url}
              alt={`${brand.name} cover`}
              fill
              sizes="(max-width: 1024px) 100vw, 960px"
              className="object-cover"
              fallback={null}
            />
          ) : null}
          {brand.is_featured ? (
            <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[10px] font-bold text-primary-700 shadow-sm">
              <BadgeCheck className="h-3 w-3" aria-hidden="true" /> Featured brand
            </span>
          ) : null}
        </div>

        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:p-6">
          <span className="relative -mt-14 flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-white shadow-sm sm:-mt-16 sm:h-24 sm:w-24">
            {brand.logo_url ? (
              <StoredImage
                src={brand.logo_url}
                alt={`${brand.name} logo`}
                fill
                sizes="96px"
                fallback={<span className="text-lg font-black tracking-tight text-primary-700">{brandMonogram(brand.name)}</span>}
                className="object-contain p-2"
              />
            ) : (
              <span className="text-lg font-black tracking-tight text-primary-700">{brandMonogram(brand.name)}</span>
            )}
          </span>

          <div className="min-w-0 flex-1">
            <p className="shop-eyebrow">Brand</p>
            <h1 className="shop-heading mt-1 break-words font-semibold tracking-tight text-slate-950">{brand.name}</h1>
            {brand.description?.trim() ? (
              <p className="mt-2 max-w-2xl whitespace-pre-line text-xs leading-5 text-slate-600 sm:text-sm">{brand.description}</p>
            ) : null}
            {data.productCount != null ? (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
                <Package className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {data.productCount} active product{data.productCount === 1 ? '' : 's'} at your retailer prices
              </p>
            ) : (
              <p className="mt-2 text-xs text-slate-500">Product details could not be loaded right now.</p>
            )}
          </div>

          <Link
            href={`/retailer/catalog?brand=${brand.id}`}
            className="inline-flex min-h-11 w-fit items-center gap-1.5 self-start rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition hover:border-primary-200 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 sm:self-center"
          >
            <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Full catalog
          </Link>
        </div>

        {/* Super-Admin promotional content, only when configured. */}
        {hasPromotion ? (
          <div className="mx-5 mb-5 rounded-xl border border-primary-100 bg-primary-50/60 p-4 sm:mx-6 sm:mb-6">
            {brand.promo_headline?.trim() ? (
              <p className="text-sm font-bold text-primary-800">{brand.promo_headline}</p>
            ) : null}
            {brand.promo_body?.trim() ? (
              <p className="mt-1 text-xs leading-5 text-slate-700">{brand.promo_body}</p>
            ) : null}
            {promoHref ? (
              promoHref.external ? (
                <a
                  href={promoHref.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary-600 px-4 text-xs font-bold text-white transition hover:bg-primary-700"
                >
                  {brand.promo_cta_label?.trim() || 'Shop this brand'}
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <Link
                  href={promoHref.href}
                  className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary-600 px-4 text-xs font-bold text-white transition hover:bg-primary-700"
                >
                  {brand.promo_cta_label?.trim() || 'Shop this brand'}
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )
            ) : null}
          </div>
        ) : null}
      </section>

      {data.productCount === 0 ? (
        <section className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white px-5 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-50 text-slate-400">
            <Package className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-base font-bold text-slate-900">No active products from {brand.name} yet</h2>
          <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
            Products appear here as soon as they are listed and active. Browse the full catalog in the meantime.
          </p>
          <Link
            href="/retailer/catalog"
            className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 text-xs font-bold text-white shadow-sm transition hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
          >
            Browse catalog <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </section>
      ) : (
        <section aria-label={`${brand.name} products`} className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="shop-eyebrow">What&apos;s available</p>
              <h2 className="mt-0.5 text-lg font-bold text-slate-900 sm:text-xl">{brand.name} products</h2>
            </div>
            <BrandProductToolbar brandId={brand.id} sort={sort} />
          </div>

          {data.errors.pricing ? (
            <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-800">
              Current pricing could not be loaded. Products are listed below; add-to-cart activates once prices can be verified.
            </p>
          ) : null}
          {data.resultCapped ? (
            <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">
              Showing the first {data.productCount ?? data.products.length} products for this brand. Use search in the
              catalog to find anything beyond.
            </p>
          ) : null}

          <InfiniteScrollProvider
            loader={loadMoreBrandProducts}
            initialCursor={data.nextCursor}
            initialHasMore={data.hasMore}
            resetKey={`${brand.id}:${sort}`}
          >
            <div className="grid grid-cols-2 items-stretch gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
              <InfiniteScrollRows
                skeleton={
                  <>
                    {[0, 1, 2, 3].map((index) => (
                      <div
                        key={index}
                        aria-hidden="true"
                        className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-slate-50"
                      />
                    ))}
                  </>
                }
              >
                {products.map((product) => (
                  <ProductCard key={product.id} {...product} />
                ))}
              </InfiniteScrollRows>
            </div>

            <InfiniteScrollStatus endLabel="No more products" loadingLabel="Loading more products…" />
          </InfiniteScrollProvider>
        </section>
      )}
    </div>
  );
}
