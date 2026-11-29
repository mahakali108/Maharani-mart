import Link from 'next/link';
import { BadgeCheck, ChevronRight, Search, Sparkles } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requireUser } from '@/lib/auth/session';
import { BrandDirectory } from '@/components/retailer/brand-directory';
import { BrandRail } from '@/components/retailer/brand-rail';
import type { BrandCardData } from '@/components/retailer/brand-card';
import { loadBrandDirectory } from '@/lib/retailer/brand-detail';
import { buildBrandShowcase } from '@/lib/retailer/brand-showcase';

/**
 * Premium brand homepage.
 *
 * Three rails (featured / popular / recently added) over the REAL `brands` rows,
 * then the full searchable directory. Every rail is drawn only when it has
 * brands, so a shop with two brands does not show three empty shelves.
 *
 * Ordering, the featured flag and the presentation copy all come from the
 * Super Admin's brand editor (`/admin/catalog/brands/<id>`); this page renders
 * what is configured and never invents a brand, a logo or a count.
 */
export default async function RetailerBrandsPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ category?: string; q?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  await requireUser();
  const supabase = await createClient();
  const categoryId = searchParams.category?.trim() ?? '';
  const initialQuery = (searchParams.q ?? '').trim();
  const directory = await loadBrandDirectory(supabase, categoryId || undefined);

  const brands: BrandCardData[] = directory.brands.map((brand) => ({
    id: brand.id,
    name: brand.name,
    logo_url: brand.logo_url,
    productCount: brand.productCount,
  }));
  const selectedCategory = directory.categories.find((category) => category.id === categoryId) ?? null;
  const showcase = buildBrandShowcase(directory.presentation, directory.counts);

  return (
    <div className="space-y-5 sm:space-y-7">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 sm:text-xs">
        <Link href="/retailer/home" className="hover:text-primary-600">
          Home
        </Link>
        <ChevronRight className="h-3 w-3" aria-hidden="true" />
        <span className="text-slate-800">Brands</span>
      </div>

      <section className="overflow-hidden rounded-3xl border border-lavender-200 bg-gradient-to-br from-lavender-50 via-white to-ivory-50 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary-600 to-primary-700 text-white shadow-sm">
            <BadgeCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="shop-eyebrow">Trusted brands</p>
            <h1 className="shop-heading mt-1 font-semibold tracking-tight text-slate-950">Shop by brand</h1>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-600 sm:text-sm">
              Every brand your distributor stocks, at your retailer price. Pick a brand to see its full range.
            </p>
          </div>
        </div>
        {showcase.all.length > 0 ? (
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-slate-600">
            <div className="flex items-center gap-1.5">
              <dt className="font-semibold text-slate-900">{showcase.all.length}</dt>
              <dd>brand{showcase.all.length === 1 ? '' : 's'}</dd>
            </div>
            {showcase.featured.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <dt className="font-semibold text-primary-700">{showcase.featured.length}</dt>
                <dd>featured</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </section>

      {/* Rails render only where the configuration produces them. */}
      {!categoryId && showcase.featured.length > 0 ? (
        <BrandRail
          brands={showcase.featured}
          eyebrow="Featured"
          title="Featured brands"
          ariaLabel="Featured brands"
        />
      ) : null}
      {!categoryId && showcase.recent.length > 0 ? (
        <BrandRail brands={showcase.recent} eyebrow="New in the shop" title="Recently added brands" ariaLabel="Recently added brands" />
      ) : null}

      {directory.categories.length > 0 ? (
        <form action="/retailer/brands" method="get" className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="relative flex-1">
            <span className="sr-only">Filter brands by category</span>
            <select
              name="category"
              defaultValue={selectedCategory?.id ?? ''}
              className="h-12 w-full appearance-none rounded-xl border border-slate-200 bg-white px-4 pr-10 text-sm font-semibold text-slate-900 outline-none focus:border-primary-300 focus:ring-4 focus:ring-primary-50"
            >
              <option value="">All categories</option>
              {directory.categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          {initialQuery ? <input type="hidden" name="q" value={initialQuery} /> : null}
          <div className="flex gap-2">
            <button
              type="submit"
              className="flex h-12 min-w-[5.5rem] flex-1 items-center justify-center rounded-xl bg-primary-600 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 sm:flex-none"
            >
              Filter
            </button>
            {selectedCategory ? (
              <Link
                href="/retailer/brands"
                className="flex h-12 flex-1 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition hover:border-primary-200 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 sm:flex-none"
              >
                Clear
              </Link>
            ) : null}
          </div>
        </form>
      ) : null}

      {selectedCategory ? (
        <p className="text-[11px] text-slate-500" role="status">
          Showing brands with active products in <span className="font-bold text-slate-700">{selectedCategory.name}</span>.
        </p>
      ) : null}

      {brands.length > 0 ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Sparkles className="h-4 w-4 text-primary-600" aria-hidden="true" />
              All brands
            </h2>
            <span className="text-[11px] font-semibold text-slate-500">{brands.length}</span>
          </div>
          <BrandDirectory brands={brands} initialQuery={initialQuery} />
        </>
      ) : (
        <section className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white px-5 text-center">
          <BadgeCheck className="h-8 w-8 text-slate-300" aria-hidden="true" />
          <p className="mt-3 text-sm font-semibold text-slate-700">
            {selectedCategory ? `No brands in ${selectedCategory.name} yet` : 'No brands yet'}
          </p>
          <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
            {selectedCategory
              ? 'Products with a listed brand appear here. Browse the category directly to see everything available.'
              : 'Brands will appear as products are added to the catalogue.'}
          </p>
          {selectedCategory ? (
            <Link
              href={`/retailer/catalog?category=${selectedCategory.id}`}
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 text-xs font-bold text-white shadow-sm transition hover:bg-primary-700"
            >
              Browse this category <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : directory.error ? (
            <p className="mt-4 flex items-center gap-1.5 text-[11px] font-medium text-amber-800">
              <Search className="h-3.5 w-3.5" aria-hidden="true" /> The brand list could not be loaded. Try refreshing.
            </p>
          ) : null}
        </section>
      )}
    </div>
  );
}
