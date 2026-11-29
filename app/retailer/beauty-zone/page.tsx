import Link from 'next/link';
import { ArrowRight, Package, Sparkles, Tag } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getRetailerShoppingContext } from '@/lib/retailer/shopping-context';
import { pageTitle } from '@/lib/brand';
import { getServerDictionary } from '@/lib/i18n/server';
import {
  currentEpochMs,
  resolveBeautyCategoryIds,
  type BeautyTaxonomyNode,
} from '@/lib/retailer/beauty-zone';
import {
  loadCatalogPricing,
  loadFavoriteIds,
  priceCatalogRows,
  PRODUCT_CARD_SELECT,
  toPricedCard,
  type CatalogProductRow,
} from '@/lib/retailer/catalog';
import { BannerSlot } from '@/components/retailer/banner-slot';
import { loadPlacementBanners } from '@/lib/retailer/placement-banners';
import { CategoryCard } from '@/components/retailer/category-card';
import { BrandCard, type BrandCardData } from '@/components/retailer/brand-card';
import { ProductCard } from '@/components/retailer/product-card';
import { ProductRail } from '@/components/retailer/product-rail';
import { WholesaleDealCard } from '@/components/retailer/wholesale-deal-card';
import { SectionHeading } from '@/components/retailer/section-heading';
import { cn } from '@/lib/utils/cn';

export const metadata = {
  title: pageTitle('Beauty Zone'),
};

export default async function RetailerBeautyZonePage({
  searchParams,
}: {
  searchParams?: Promise<{ category?: string; brand?: string }>;
}) {
  const [{ user, retailer, profileUnavailable }, { locale, t }, resolvedSearch] = await Promise.all([
    getRetailerShoppingContext(),
    getServerDictionary(),
    searchParams ? searchParams : Promise.resolve({} as { category?: string; brand?: string }),
  ]);

  const selectedCategory = resolvedSearch?.category?.trim() || '';
  const selectedBrand = resolvedSearch?.brand?.trim() || '';
  const supabase = await createClient();
  const areaId = retailer?.area_id ?? null;
  const nowMs = currentEpochMs();

  const [catRes, brandRes, favIds, topSalesRes] = await Promise.all([
    supabase
      .from('categories')
      .select('id, name, image_url, parent_id, compliance_scope')
      .eq('is_active', true)
      .order('sort_order')
      .returns<BeautyTaxonomyNode[]>(),
    supabase
      .from('brands')
      .select('id, name, logo_url')
      .eq('is_active', true)
      .order('name')
      .returns<BrandCardData[]>(),
    loadFavoriteIds(supabase, user.id),
    Promise.resolve(
      supabase
        .from('mv_top_products' as never)
        .select('product_id, total_quantity')
        .order('total_quantity', { ascending: false })
        .limit(30),
    ).catch(() => ({ data: null })),
  ]);

  const allCategories = catRes.data ?? [];
  const beautyCategoryIdSet = resolveBeautyCategoryIds(allCategories);
  const beautyCategories = allCategories.filter((c) => beautyCategoryIdSet.has(c.id));

  let beautyProducts: CatalogProductRow[] = [];
  if (beautyCategoryIdSet.size > 0) {
    let prodQuery = supabase
      .from('products')
      .select(PRODUCT_CARD_SELECT)
      .eq('is_active', true)
      .in('category_id', [...beautyCategoryIdSet])
      .order('created_at', { ascending: false })
      .limit(120);

    if (selectedCategory && beautyCategoryIdSet.has(selectedCategory)) {
      const childIds = beautyCategories
        .filter((c) => c.id === selectedCategory || c.parent_id === selectedCategory)
        .map((c) => c.id);
      prodQuery = prodQuery.in('category_id', childIds.length ? childIds : [selectedCategory]);
    }
    if (selectedBrand) {
      prodQuery = prodQuery.eq('brand_id', selectedBrand);
    }
    const prodRes = await prodQuery.returns<CatalogProductRow[]>();
    beautyProducts = prodRes.data ?? [];
  }

  let pricingData = null;
  if (beautyProducts.length > 0 && retailer && !profileUnavailable) {
    try {
      pricingData = await loadCatalogPricing(supabase, beautyProducts, user.id, areaId);
    } catch {
      pricingData = null;
    }
  }

  const pricedCards = pricingData
    ? priceCatalogRows(beautyProducts, pricingData, favIds)
    : beautyProducts.map((p) =>
        toPricedCard(p, null, { pricingUnavailable: true, isFavorite: favIds.has(p.id) }),
      );

  const cardById = new Map(pricedCards.map((c) => [c.id, c]));
  const productCountByBrand = new Map<string, number>();
  const productCountByCat = new Map<string, number>();
  for (const row of beautyProducts) {
    if (row.brand_id) productCountByBrand.set(row.brand_id, (productCountByBrand.get(row.brand_id) ?? 0) + 1);
    if (row.category_id) productCountByCat.set(row.category_id, (productCountByCat.get(row.category_id) ?? 0) + 1);
  }

  const beautyBrands = (brandRes.data ?? [])
    .filter((b) => productCountByBrand.has(b.id))
    .map((b) => ({ ...b, productCount: productCountByBrand.get(b.id) }));

  const topSalesIds = (
    Array.isArray(topSalesRes?.data)
      ? (topSalesRes.data as Array<{ product_id?: string; total_quantity?: number }>)
      : []
  )
    .filter((r) => typeof r.product_id === 'string' && Number(r.total_quantity ?? 0) > 0)
    .map((r) => r.product_id!);

  const bestSellers = topSalesIds
    .map((id) => cardById.get(id))
    .filter((c): c is NonNullable<typeof c> => !!c)
    .slice(0, 8);

  const newArrivals = pricedCards.filter((c) => c.isNewLaunch).slice(0, 8);
  const beautyDeals = pricedCards
    .filter((c) => c.bestSlab && c.availability !== 'out_of_stock')
    .slice(0, 4);

  /**
   * Beauty Zone promotions come from the `beauty_zone` placement now, so an
   * operator can schedule and target them like any other slot, and the device /
   * audience / area rules are the same ones every other slot uses.
   *
   * The historical keyword rule is kept as an ADDITIONAL filter (`matchText`):
   * banners that only ever appeared here because their title said "skin" must
   * keep appearing, and a banner an operator targets at this slot must appear
   * too. Either way the destination still goes through `resolveBannerTarget`,
   * so a `javascript:` link remains null.
   */
  const beautyZoneBanners = await loadPlacementBanners(supabase, {
    placement: 'beauty_zone',
    areaId,
    retailerId: user.id,
    nowMs,
    matchText: /beauty|cosmetic|skin|makeup|personal/i,
  });

  return (
    <div className="shop-page">
      {/* Signature Theme 8 Pink + Purple + Accent Gold Hero */}
      <section className="bg-beauty-gradient relative overflow-hidden rounded-3xl p-6 text-white shadow-premium sm:p-9">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-16 h-64 w-64 rounded-full bg-white/10 blur-2xl"
        />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-amber-300">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {t.beautyZone.eyebrow}
            </span>
            <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
              {t.beautyZone.title}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-white/90 sm:text-base">
              {t.beautyZone.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <Link
              href="/retailer/catalog"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 text-xs font-semibold text-primary-700 shadow-sm transition hover:bg-ivory-50"
            >
              <span>{t.home.browseCatalog}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            {(selectedCategory || selectedBrand) && (
              <Link
                href="/retailer/beauty-zone"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/30 bg-white/15 px-4 text-xs font-semibold text-white transition hover:bg-white/25"
              >
                {t.common.clear}
              </Link>
            )}
          </div>
        </div>
      </section>

      {beautyZoneBanners.length > 0 ? (
        <BannerSlot
          banners={beautyZoneBanners.map((banner) => ({ ...banner, placement: 'beauty_zone' }))}
          className="overflow-hidden rounded-3xl"
        />
      ) : null}

      {/* Makeup / Skincare / Personal Care Category Tiles + Filter Chips */}
      {beautyCategories.length > 0 && (
        <section className="shop-panel space-y-4 p-4 sm:p-5" aria-label={t.beautyZone.categoriesTitle}>
          <SectionHeading
            title={t.beautyZone.categoriesTitle}
            href="/retailer/categories"
            linkLabel={t.common.viewAll}
          />
          <div className="flex flex-wrap gap-2">
            <Link
              href="/retailer/beauty-zone"
              className={cn(
                'inline-flex min-h-11 items-center rounded-xl px-3.5 text-xs font-semibold transition',
                !selectedCategory
                  ? 'bg-primary-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-ivory-50 text-slate-700 hover:border-primary-600',
              )}
            >
              {locale === 'hi' ? 'सभी श्रेणियाँ' : 'All Beauty'}
            </Link>
            {beautyCategories.map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <Link
                  key={cat.id}
                  href={active ? '/retailer/beauty-zone' : `/retailer/beauty-zone?category=${cat.id}`}
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition',
                    active
                      ? 'bg-primary-600 text-white shadow-sm'
                      : 'border border-slate-200 bg-ivory-50 text-slate-700 hover:border-primary-600',
                  )}
                >
                  <span>{cat.name}</span>
                </Link>
              );
            })}
          </div>
          <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 lg:grid-cols-8">
            {beautyCategories.slice(0, 8).map((cat) => (
              <li key={cat.id} className="discovery-tile min-w-0">
                <CategoryCard
                  category={{
                    id: cat.id,
                    name: cat.name,
                    image_url: cat.image_url ?? null,
                    productCount: productCountByCat.get(cat.id),
                  }}
                  compact
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Beauty Brand Showcase */}
      {beautyBrands.length > 0 && (
        <section className="shop-panel space-y-4 p-4 sm:p-5" aria-label={t.beautyZone.brandsTitle}>
          <SectionHeading
            title={t.beautyZone.brandsTitle}
            href="/retailer/brands"
            linkLabel={t.common.viewAll}
          />
          <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {beautyBrands.slice(0, 10).map((brand) => (
              <li key={brand.id} className="min-w-0">
                <BrandCard brand={brand} compact />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Beauty Wholesale Slab Deals */}
      {beautyDeals.length > 0 && (
        <section className="space-y-4 rounded-2xl border border-marketing-border bg-marketing-surface p-4 sm:p-5">
          <SectionHeading
            eyebrow={locale === 'hi' ? 'मात्रा स्लैब बचत' : 'Quantity slab savings'}
            title={t.beautyZone.dealsTitle}
          />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {beautyDeals.map((prod) => (
              <WholesaleDealCard key={prod.id} product={prod} />
            ))}
          </div>
        </section>
      )}

      {/* Beauty Best Sellers (only when real order quantities exist) */}
      {bestSellers.length > 0 && (
        <ProductRail
          eyebrow={t.home.bestSellersSubtitle}
          title={t.beautyZone.bestSellersTitle}
          products={bestSellers}
        />
      )}

      {/* New in Beauty */}
      {newArrivals.length > 0 && (
        <ProductRail
          eyebrow={locale === 'hi' ? 'नवीनतम लॉन्च' : 'Fresh launches'}
          title={t.beautyZone.newArrivalsTitle}
          products={newArrivals}
        />
      )}

      {/* Complete Beauty & Personal Care Grid */}
      <section className="space-y-4">
        <SectionHeading
          eyebrow={`${pricedCards.length} ${t.common.itemsCount}`}
          title={t.beautyZone.allBeautyTitle}
          href="/retailer/catalog"
          linkLabel={t.home.browseCatalog}
        />
        {pricedCards.length > 0 ? (
          <div className="grid grid-cols-2 items-stretch gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {pricedCards.map((prod) => (
              <ProductCard key={prod.id} {...prod} />
            ))}
          </div>
        ) : (
          <div className="shop-panel flex flex-col items-center justify-center p-8 text-center sm:p-12">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-lavender-100 text-primary-700">
              {beautyCategoryIdSet.size > 0 ? (
                <Tag className="h-6 w-6" aria-hidden="true" />
              ) : (
                <Package className="h-6 w-6" aria-hidden="true" />
              )}
            </span>
            <h2 className="mt-4 text-base font-semibold text-slate-900">
              {t.beautyZone.emptyTitle}
            </h2>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
              {t.beautyZone.emptySubtitle}
            </p>
            <Link
              href="/retailer/catalog"
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 text-xs font-semibold text-white transition hover:bg-primary-700"
            >
              <span>{t.home.browseCatalog}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
