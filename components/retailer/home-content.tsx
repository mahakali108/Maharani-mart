import Link from 'next/link';
import {
  ArrowRight, BadgePercent, BarChart3, CalendarDays, Clock3, Headset, LayoutGrid, MapPin,
  Search, Package, ReceiptText, RotateCcw, ShieldCheck, ShoppingBag, Sparkles, Store, Tag, Truck,
} from 'lucide-react';
import { formatIndiaDate } from '@/lib/datetime/india';
import { BrandCard } from '@/components/retailer/brand-card';
import { BrandRail } from '@/components/retailer/brand-rail';
import { CategoryCard } from '@/components/retailer/category-card';
import { ProductCard } from '@/components/retailer/product-card';
import { ProductRail } from '@/components/retailer/product-rail';
import { PromoCarousel, type PromoBannerData } from '@/components/retailer/promo-carousel';
import { RecentlyViewedRail } from '@/components/retailer/recently-viewed';
import { SectionHeading } from '@/components/retailer/section-heading';
import { HomeQuickActions } from '@/components/retailer/home-quick-actions';
import { HomeCartSummary } from '@/components/retailer/home-cart-summary';
import { HomeReorderCard } from '@/components/retailer/home-reorder-card';
import { HomeRefreshButton } from '@/components/retailer/home-refresh-button';
import { WholesaleDealCard } from '@/components/retailer/wholesale-deal-card';
import { BannerSlot } from '@/components/retailer/banner-slot';
import type { StudioBannerData } from '@/components/retailer/studio-banner';
import type { RetailerHomeData } from '@/lib/retailer/home-data';
import type { HomeService } from '@/lib/retailer/home-services';
import type { WalletSummary } from '@/lib/retailer/wallet';
import { CoinsBalanceCard } from '@/components/retailer/coins-balance-card';
import { SERVICE_AREA_LABEL } from '@/lib/config/service-area';
import { BRAND } from '@/lib/brand';
import { getDictionary, type AppLocale } from '@/lib/i18n';
import { DEFAULT_HOME_SECTIONS, type HomeSectionKey } from '@/lib/storefront/experience';

export interface HomeContentProps {
  branding?: { display_name: string; tagline: string };
  locale?: AppLocale;
  data: RetailerHomeData;
  retailerName?: string | null;
  shopName?: string | null;
  areaName?: string | null;
  address?: string | null;
  profileUnavailable?: boolean;
  wallet: WalletSummary | null;
  services: HomeService[];
}

/** Presentational server component. All business records/terms come from the
 * request's live data loader; no fixtures, database SDK or duplicate fetches. */
/**
 * `RetailerHomeData` carries promo banners in the SERVER's snake_case shape
 * (`image_url`, `bg_color`, …) because the same objects feed the legacy
 * `PromoCarousel` props. `BannerSlot` speaks the camelCase studio shape, so this
 * is the one place the two meet — no field is dropped, and a missing column
 * stays `null` rather than becoming an empty string.
 */
function dealBannerForSlot(banner: PromoBannerData): StudioBannerData & { placement: string } {
  return {
    id: banner.id,
    title: banner.title,
    subtitle: banner.subtitle ?? null,
    description: banner.description ?? null,
    badgeText: banner.badge_text ?? null,
    altText: banner.alt_text ?? null,
    imageUrl: banner.image_url,
    imageUrlMobile: banner.image_url_mobile ?? null,
    linkUrl: banner.link_url ?? null,
    ctaLabel: banner.cta_label ?? null,
    layout: banner.layout ?? null,
    bgColor: banner.bg_color ?? null,
    textColor: banner.text_color ?? null,
    gradientFrom: banner.gradient_from ?? null,
    gradientTo: banner.gradient_to ?? null,
    overlayOpacity: banner.overlay_opacity ?? 0,
    countdown: banner.countdown ?? null,
    placement: 'deals',
  };
}

export function HomeContent({
  branding,
  locale = 'en',
  data,
  retailerName,
  shopName,
  areaName,
  address,
  profileUnavailable,
  wallet,
  services,
}: HomeContentProps) {
  const hi = locale === 'hi';
  const t = getDictionary(locale);
  const name = retailerName?.trim();
  const shop = shopName?.trim();
  const location = areaName?.trim() || address?.trim();
  const featured = data.products.slice(0, 8);
  const deals = data.products
    .filter((product) => product.bestSlab && product.availability !== 'out_of_stock')
    .sort((a, b) => (b.fromPrice! - b.bestSlab!.pricePerPiece) - (a.fromPrice! - a.bestSlab!.pricePerPiece))
    .slice(0, 4);
  const hasNewLaunches = data.products.some((product) => product.isNewLaunch);
  const newArrivals = (hasNewLaunches ? data.products.filter((product) => product.isNewLaunch) : data.products).slice(0, 8);
  const bestSellers = data.bestSellers ?? [];
  const trending = data.trending ?? [];
  const beautyZone = data.beautyZone ?? [];
  const recommended = data.recommended ?? [];
  const hasError = Object.values(data.errors).some(Boolean) || profileUnavailable;

  const configuredSections = (data.sections && data.sections.length > 0 ? data.sections : DEFAULT_HOME_SECTIONS)
    .filter((s) => s.isEnabled)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  function renderSection(key: HomeSectionKey, titleEn: string, titleHi: string) {
    const customTitle = hi ? titleHi : titleEn;
    switch (key) {
      case 'promo_banners':
        // Hero carousel plus the optional slim strip beneath it. Both are
        // separate ADMIN PLACEMENTS, so an operator can fill the strip without
        // touching the hero; when it is empty nothing is rendered at all.
        return (
          <div key={key} className="space-y-3">
            <PromoCarousel banners={data.banners} placement="homepage_hero" />
            {data.secondaryBanners && data.secondaryBanners.length > 0 ? (
              <PromoCarousel banners={data.secondaryBanners} placement="homepage_secondary" compact />
            ) : null}
          </div>
        );

      case 'categories':
        return (
          <section key={key} aria-label="Shop by category" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <SectionHeading
              eyebrow={hi ? 'श्रेणियाँ चुनें' : 'Find your aisle'}
              title={hi ? customTitle : 'Shop by category'}
              href="/retailer/categories"
              linkLabel={hi ? 'सभी श्रेणियाँ देखें' : 'View all categories'}
            />
            {data.categories.length ? (
              <ul className="grid grid-cols-4 gap-2.5 sm:grid-cols-5 lg:grid-cols-10">
                {data.categories.map((category) => (
                  <li className="discovery-tile min-w-0" key={category.id}>
                    <CategoryCard category={category} compact />
                  </li>
                ))}
              </ul>
            ) : (
              <HomeEmptyState
                icon={LayoutGrid}
                title={data.errors.categories ? (hi ? 'श्रेणियाँ अस्थायी रूप से अनुपलब्ध हैं' : 'Categories are temporarily unavailable') : (hi ? 'अभी कोई श्रेणी उपलब्ध नहीं है' : 'No categories available yet')}
                body={hi ? 'आप उत्पादों को देखने के लिए कैटलॉग खोल सकते हैं।' : 'You can still open the catalog to look for products.'}
                href="/retailer/catalog"
                linkLabel={hi ? 'कैटलॉग देखें' : 'Browse catalog'}
              />
            )}
          </section>
        );

      case 'beauty_zone':
        if (beautyZone.length === 0) return null;
        return (
          <section
            key={key}
            aria-label="Beauty Zone"
            className="overflow-hidden rounded-3xl border border-marketing-border bg-marketing-surface shadow-card"
          >
            <div className="bg-beauty-gradient flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-white sm:px-6">
              <div>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {t.beautyZone.eyebrow}
                </span>
                <h2 className="mt-1 text-lg font-bold tracking-tight sm:text-xl">{customTitle}</h2>
                <p className="text-xs text-white/85">{t.home.beautyZoneSubtitle}</p>
              </div>
              <Link
                href="/retailer/beauty-zone"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-4 text-xs font-semibold text-primary-700 shadow-sm transition hover:bg-ivory-50"
              >
                <span>{t.home.exploreBeautyZone}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="p-4 sm:p-5">
              <div className="grid grid-cols-2 items-stretch gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
                {beautyZone.slice(0, 8).map((product) => (
                  <ProductCard key={product.id} {...product} />
                ))}
              </div>
            </div>
          </section>
        );

      case 'popular_brands':
        // The premium showcase rails. Each rail is optional and is only drawn
        // when it has real brands; the full directory is one tap away.
        if (!data.brandShowcase?.all.length && !data.brands.length) return null;
        return (
          <section key={key} aria-label="Shop by brand" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <SectionHeading
              eyebrow={hi ? 'लोकप्रिय ब्रांड्स' : 'Find your favourites'}
              title={hi ? customTitle : 'Shop by brand'}
              href="/retailer/brands"
              linkLabel={hi ? 'सभी ब्रांड्स देखें' : 'View all brands'}
            />
            {data.brandShowcase?.featured.length ? (
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-primary-600">
                  <Sparkles className="h-3 w-3" aria-hidden="true" /> Featured brands
                </p>
                <BrandRail brands={data.brandShowcase.featured} />
              </div>
            ) : null}
            {data.brandShowcase && data.brandShowcase.all.length > 0 ? (
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {(data.brandShowcase.popular.length ? data.brandShowcase.popular : data.brandShowcase.all)
                  .slice(0, 10)
                  .map((brand) => (
                    <li className="min-w-0" key={brand.id}>
                      <BrandCard
                        brand={{ id: brand.id, name: brand.name, logo_url: brand.logoUrl, productCount: brand.productCount ?? undefined }}
                        compact
                      />
                    </li>
                  ))}
              </ul>
            ) : (
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {data.brands.slice(0, 10).map((brand) => (
                  <li className="min-w-0" key={brand.id}>
                    <BrandCard brand={brand} compact />
                  </li>
                ))}
              </ul>
            )}
          </section>
        );

      case 'best_sellers':
        if (!bestSellers.length) return null;
        return (
          <ProductRail
            key={key}
            eyebrow={t.home.bestSellersSubtitle}
            title={customTitle}
            href="/retailer/catalog?sort=frequent"
            linkLabel={t.common.viewAll}
            products={bestSellers}
          />
        );

      case 'trending':
        if (!trending.length) return null;
        return (
          <ProductRail
            key={key}
            eyebrow={t.home.trendingSubtitle}
            title={customTitle}
            href="/retailer/catalog"
            linkLabel={t.common.viewAll}
            products={trending}
          />
        );

      case 'special_offers':
        return (
          <section key={key} aria-label="Offers and coupons" className="space-y-4 rounded-2xl border border-mint-100 bg-mint-50/40 p-4 sm:p-5">
            <SectionHeading
              eyebrow={hi ? 'रीस्टॉक पर अधिक बचत' : 'Save more on restocks'}
              title={hi ? customTitle : 'Offers & coupons'}
              href="/retailer/schemes"
              linkLabel={hi ? 'सभी ऑफ़र देखें' : 'View all offers'}
            />
            {data.schemes.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {data.schemes.slice(0, 3).map((scheme) => (
                  <article key={scheme.id} className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-50 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-primary-700">
                        <Tag className="h-3 w-3" aria-hidden="true" /> {scheme.is_festival ? (hi ? 'त्योहार ऑफ़र' : 'Festival offer') : (hi ? 'रिटेलर स्कीम' : 'Retailer scheme')}
                      </span>
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                        <CalendarDays className="h-3 w-3" aria-hidden="true" /> {hi ? 'तक:' : 'Till'} {formatIndiaDate(scheme.ends_at)}
                      </span>
                    </div>
                    <h3 className="mt-2 truncate text-sm font-bold text-slate-900">{scheme.name}</h3>
                    {scheme.description ? <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-slate-600">{scheme.description}</p> : null}
                    <Link href="/retailer/catalog?offers=1" className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-primary-600 px-3 text-[10px] font-bold text-white transition hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600">
                      {hi ? 'उत्पाद देखें' : 'View products'} <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </article>
                ))}
              </div>
            ) : null}
            {deals.length ? (
              <>
                <p className="text-xs leading-5 text-slate-600">
                  {hi
                    ? 'अधिक मात्रा के स्लैब पर अतिरिक्त बचत पाएं। प्रत्येक डील में आवश्यक मात्रा दिखाई गई है।'
                    : 'Buy more, save more with configured quantity rates. Each deal shows the quantity needed to unlock it.'}
                </p>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {deals.map((product) => (
                    <WholesaleDealCard key={product.id} product={product} />
                  ))}
                </div>
              </>
            ) : null}
            {/* The `deals` slot sits INSIDE the offers section, beside the real
                quantity offers and wholesale deal cards. It renders nothing when
                the operator has not filled it, so it never becomes a gap above
                the empty state. */}
            {data.dealBanners.length ? (
              <BannerSlot
                banners={data.dealBanners.map(dealBannerForSlot)}
                compact
                className="mt-3 overflow-hidden rounded-2xl"
              />
            ) : null}
            {!data.schemes.length && !deals.length ? (
              <HomeEmptyState
                icon={BadgePercent}
                title={data.errors.schemes || data.errors.pricing ? (hi ? 'ऑफ़र अस्थायी रूप से अनुपलब्ध हैं' : 'Offers are temporarily unavailable') : (hi ? 'अभी कोई विशेष ऑफ़र लाइव नहीं है' : 'No offers live right now')}
                body={hi ? 'सक्रिय स्कीम्स लाइव होने पर यहाँ दिखाई देंगी। आपकी थोक कीमतें लागू रहेंगी।' : 'Active schemes and festival offers appear here when they go live. Your current wholesale prices still apply.'}
                href="/retailer/schemes"
                linkLabel={hi ? 'ऑफ़र देखें' : 'Check offers'}
              />
            ) : null}
          </section>
        );

      case 'wholesale_deals':
        // Rendered inside special_offers when special_offers is enabled; standalone only if special_offers is disabled.
        if (configuredSections.some((s) => s.sectionKey === 'special_offers') || !deals.length) return null;
        return (
          <section key={key} aria-label="Wholesale deals" className="space-y-4">
            <SectionHeading eyebrow={t.home.wholesaleDealsSubtitle} title={customTitle} href="/retailer/catalog?offers=1" linkLabel={t.common.viewAll} />
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {deals.map((product) => (
                <WholesaleDealCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        );

      case 'frequently_ordered':
        return (
          <section key={key} id="home-reorder" aria-label="Buy again" className="scroll-mt-36 space-y-4">
            <SectionHeading
              eyebrow={hi ? 'आपकी दुकान के नियमित उत्पाद' : 'Your shop’s essentials'}
              title={hi ? 'फिर से मँगाएँ' : 'Buy again'}
              href="/retailer/orders"
              linkLabel={hi ? 'अपने ऑर्डर देखें' : 'View your orders'}
            />
            <p className="text-xs leading-5 text-slate-600">
              {hi
                ? 'आपके हाल ही में खरीदे गए पैक और पिछली मात्रा। आज की लाइव कीमतें और MOQ लागू होंगे।'
                : 'Your recently purchased packs, with last-ordered quantities. Today’s prices and minimums apply.'}
            </p>
            {data.reorders.length ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {data.reorders.map((item) => (
                  <HomeReorderCard key={item.packId ?? item.productId} item={item} />
                ))}
              </div>
            ) : (
              <HomeEmptyState
                icon={RotateCcw}
                title={data.errors.history ? (hi ? 'ऑर्डर इतिहास अस्थायी रूप से अनुपलब्ध है' : 'Order history is temporarily unavailable') : (hi ? 'अगली बार एक टैप में री-ऑर्डर करें' : 'Make your next restock a one-tap reorder')}
                body={hi ? 'आपके कन्फ़र्म किए गए ऑर्डर्स के उत्पाद यहाँ दिखाई देंगे।' : 'Products from your confirmed orders will appear here. Start with the catalog, or review your existing orders.'}
                href="/retailer/orders"
                linkLabel={hi ? 'ऑर्डर देखें' : 'View orders'}
              />
            )}
            {data.frequent.length ? (
              <ProductRail
                title={hi ? customTitle : 'Frequently ordered by you'}
                href="/retailer/catalog?sort=frequent"
                linkLabel={hi ? 'उत्पाद देखें' : 'View products'}
                products={data.frequent}
              />
            ) : null}
          </section>
        );

      case 'recommended':
        if (!recommended.length) return null;
        return (
          <ProductRail
            key={key}
            eyebrow={hi ? 'आपकी पसंद के अनुसार' : 'Picked for your shop'}
            title={customTitle}
            href="/retailer/catalog"
            linkLabel={t.common.viewAll}
            products={recommended}
          />
        );

      case 'recently_added':
        if (!newArrivals.length) return null;
        return (
          <ProductRail
            key={key}
            eyebrow={hi ? 'कैटलॉग में नया' : 'Fresh in the catalog'}
            title={hi ? customTitle : 'New arrivals'}
            href={hasNewLaunches ? '/retailer/catalog?new=1' : '/retailer/catalog?sort=newest'}
            linkLabel={hi ? 'नए उत्पाद देखें' : 'View new products'}
            products={newArrivals}
          />
        );

      case 'recently_viewed':
        return <RecentlyViewedRail key={key} />;

      default:
        return null;
    }
  }

  return (
    <div className="min-w-0 space-y-6 sm:space-y-8">
      <section
        aria-labelledby="home-welcome"
        className="relative overflow-hidden rounded-[1.75rem] border border-marketing-border bg-marketing-surface shadow-card"
      >
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-marketing-berry-100/80 blur-2xl sm:h-96 sm:w-96" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-20 h-64 w-64 rounded-full border-[36px] border-amber-200/60" />
        <div className="relative grid gap-6 p-5 sm:p-8 lg:grid-cols-[1.35fr_1fr] lg:gap-10 lg:p-10">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-marketing-action">
              <Store className="h-4 w-4" aria-hidden="true" /> {branding?.display_name ?? BRAND.name}
            </p>
            <h1 id="home-welcome" className="mt-4 max-w-xl text-3xl font-semibold leading-[1.08] tracking-tight text-marketing-heading sm:text-4xl lg:text-[3.25rem]">
              {hi ? (
                <>
                  स्मार्ट खरीदारी,<br />
                  <span className="text-marketing-action">बेहतर ज़िंदगी।</span>
                </>
              ) : (
                <>
                  Your next restock,<br />
                  <span className="text-marketing-action">beautifully simple.</span>
                </>
              )}
            </h1>
            <p className="mt-4 text-sm font-semibold text-marketing-text">
              {name
                ? hi
                  ? `स्वागत है, ${name}`
                  : `Welcome, ${name}`
                : hi
                  ? `${BRAND.name} में आपका स्वागत है`
                  : 'Welcome to Maharani Traders'}
            </p>
            <p className="mt-1 max-w-md text-xs leading-6 text-marketing-text-secondary sm:text-sm">
              {branding?.tagline ?? (hi ? t.home.heroSubtitle : 'Discover products for your shelves, compare pack sizes and order at your wholesale piece price.')}
            </p>
            <form action="/retailer/catalog" role="search" aria-label="Search wholesale catalogue" className="mt-5 flex max-w-lg items-center gap-2 rounded-xl border border-marketing-border bg-white p-1.5 shadow-sm focus-within:ring-2 focus-within:ring-primary-600">
              <Search aria-hidden="true" className="ml-2 h-5 w-5 shrink-0 text-primary-700" />
              <input name="q" type="search" aria-label="Product search" placeholder={hi ? t.common.searchPlaceholder : 'Search products or brands'} className="min-w-0 flex-1 bg-transparent py-2 text-sm text-slate-900" />
              <button className="min-h-11 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700">
                {hi ? 'खोजें' : 'Search'}
              </button>
            </form>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="/retailer/catalog" className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-marketing-action px-5 text-sm font-semibold text-marketing-on-action transition hover:bg-marketing-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-action focus-visible:ring-offset-2">
                {hi ? t.home.browseCatalog : 'Explore catalogue'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link href="/retailer/beauty-zone" className="bg-beauty-gradient inline-flex min-h-12 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition hover:opacity-95">
                <Sparkles className="h-4 w-4 text-amber-300" aria-hidden="true" /> {t.home.exploreBeautyZone}
              </Link>
              <Link href="/retailer/orders" className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-marketing-border bg-marketing-paper-50 px-4 text-sm font-semibold text-marketing-text transition hover:bg-marketing-berry-100">
                <RotateCcw className="h-4 w-4" aria-hidden="true" /> {hi ? 'फिर से खरीदें' : 'Buy again'}
              </Link>
            </div>
            <p className="mt-4 flex items-start gap-1.5 text-[11px] leading-5 text-marketing-text-secondary">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-marketing-success" aria-hidden="true" />
              {hi ? 'लाइव स्टॉक और आपकी सत्यापित थोक कीमतें चेकआउट पर पुनः जाँची जाती हैं।' : 'Live stock and your verified wholesale price, rechecked at checkout.'}
            </p>
          </div>
          <div className="flex min-w-0 flex-col justify-center gap-3">
            <div className="rounded-2xl border border-marketing-border bg-marketing-paper-50 p-4 shadow-card sm:p-5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-marketing-action">
                {hi ? 'आपकी दुकान विवरण' : 'Your business, connected'}
              </p>
              {shop ? <p className="mt-2 break-words text-lg font-semibold text-marketing-heading">{shop}</p> : null}
              {location ? (
                <p className="mt-2 flex gap-2 text-xs leading-5 text-marketing-text-secondary">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="break-words">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide">
                      {areaName ? (hi ? 'पंजीकृत क्षेत्र' : 'Registered area (not delivery coverage)') : (hi ? 'दुकान का पता' : 'Shop location')}
                    </span>
                    {location}
                  </span>
                </p>
              ) : null}
              <Link href="/retailer/account/addresses" className="mt-3 inline-flex min-h-11 items-center gap-2 text-xs font-semibold text-marketing-text underline decoration-marketing-berry-200 underline-offset-4 hover:text-marketing-action">
                {hi ? 'डिलीवरी पते प्रबंधित करें' : 'Manage delivery addresses'} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Link href="/retailer/schemes" className="rounded-2xl border border-mint-200 bg-mint-50 p-4 text-mint-800 transition hover:bg-mint-100">
                <Tag className="mb-3 h-5 w-5" aria-hidden="true" />
                <span className="block text-sm font-semibold">{hi ? 'विशेष ऑफ़र' : 'Shop offers'}</span>
                <span className="mt-1 block text-[11px]">{hi ? 'सक्रिय स्कीम्स' : 'Eligible schemes'}</span>
              </Link>
              <Link href="/retailer/quick-order" className="rounded-2xl border border-marketing-border bg-marketing-berry-100 p-4 text-marketing-heading transition hover:bg-marketing-berry-200">
                <ShoppingBag className="mb-3 h-5 w-5" aria-hidden="true" />
                <span className="block text-sm font-semibold">{hi ? 'त्वरित ऑर्डर' : 'Quick order'}</span>
                <span className="mt-1 block text-[11px]">{hi ? 'तुरंत रीस्टॉक करें' : 'Know what you need?'}</span>
              </Link>
            </div>
          </div>
        </div>
        <div className="relative flex flex-wrap items-center justify-between gap-2 border-t border-marketing-border bg-marketing-paper-50/70 px-5 py-3 text-[11px] text-marketing-text-secondary sm:px-8" data-testid="service-area-selector">
          <span className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            {areaName
              ? hi
                ? `आपका क्षेत्र: ${areaName} · चेकआउट पर PIN की पुष्टि करें`
                : `Your registered area: ${areaName} · confirm delivery PIN at checkout`
              : hi
                ? `प्रारंभिक ज़िला: ${SERVICE_AREA_LABEL} · चेकआउट पर PIN की पुष्टि करें`
                : `Initial district: ${SERVICE_AREA_LABEL} · confirm PIN at checkout`}
          </span>
          <Link href="/retailer/reports" className="inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-4 hover:text-marketing-action">
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" /> {hi ? 'खरीद रिपोर्ट' : 'Purchase reports'}
          </Link>
        </div>
      </section>

      <HomeQuickActions />

      {hasError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="min-w-0 flex-1 basis-48 text-xs leading-5 text-amber-900">
            {hi
              ? 'कुछ विवरण लोड नहीं हो सके। उपलब्ध अनुभाग अभी भी ब्राउज़ करने के लिए तैयार हैं।'
              : 'Some shop details could not be loaded. Available sections are still ready to browse; missing information is not estimated.'}
          </p>
          <HomeRefreshButton />
        </div>
      ) : null}

      {/* Featured catalogue grid always keeps core product discovery prominent */}
      <section aria-label="Featured products" className="space-y-4">
        <SectionHeading
          eyebrow={hi ? 'आपकी अगली खरीदारी के लिए' : 'For your next restock'}
          title={hi ? 'प्रमुख उत्पाद' : 'Featured products'}
          href="/retailer/catalog"
          linkLabel={hi ? 'कैटलॉग देखें' : 'Browse catalog'}
        />
        {data.errors.pricing ? (
          <p role="status" className="text-xs text-amber-800">
            {hi
              ? 'वर्तमान कीमतें लोड नहीं हो सकीं। कीमतें सत्यापित होने पर कार्ट में जोड़ने का विकल्प उपलब्ध होगा।'
              : 'Current pricing could not be loaded. Add to Cart will be available when prices can be verified.'}
          </p>
        ) : null}
        {featured.length ? (
          <div className="grid grid-cols-2 items-stretch gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {featured.map((product) => (
              <ProductCard key={product.id} {...product} />
            ))}
          </div>
        ) : (
          <HomeEmptyState
            icon={Package}
            title={data.errors.catalog ? (hi ? 'उत्पाद अस्थायी रूप से अनुपलब्ध हैं' : 'Products are temporarily unavailable') : (hi ? 'कैटलॉग तैयार हो रहा है' : 'Your catalog is getting ready')}
            body={hi ? 'सक्रिय उत्पाद और आपकी थोक कीमतें उपलब्ध होते ही यहाँ दिखाई देंगी।' : 'Active products and your current wholesale prices will appear here when available.'}
            href="/retailer/catalog"
            linkLabel={hi ? 'उत्पाद देखें' : 'Browse Products'}
          />
        )}
      </section>

      {/* Super Admin configurable homepage sections (order + enable/disable) */}
      {configuredSections.map((sec) => renderSection(sec.sectionKey, sec.titleEn, sec.titleHi))}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <HomeCartSummary cart={data.cart} />
        <HomeCoinsSummary wallet={wallet} />
      </div>

      <section aria-label="Delivery and service benefits" className="space-y-4 border-t border-slate-200 pt-6">
        <SectionHeading title={hi ? 'आपकी सेवा में' : 'Here for your business'} />
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {services.map((service) => {
            const Icon = { dispatch: Truck, delivery: Clock3, invoice: ReceiptText, moq: ShieldCheck, pricing: BadgePercent, support: Headset }[service.id];
            const content = (
              <>
                <Icon className="h-5 w-5 text-action-600" aria-hidden="true" />
                <h3 className="mt-3 text-xs font-semibold leading-5 text-slate-800">{service.title}</h3>
                <p className="mt-1 break-words text-[11px] leading-5 text-slate-500">{service.detail}</p>
              </>
            );
            const className = 'block h-full rounded-xl border border-slate-200 bg-white p-3.5';
            return (
              <li key={service.id} className="min-w-0">
                {service.href ? (
                  <Link href={service.href} className={`${className} transition hover:border-action-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-500`}>
                    {content}
                  </Link>
                ) : (
                  <div className={className}>{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-[10px] text-slate-500">
        <span>{BRAND.name} · {t.brand.tagline}</span>
        <Link href="/retailer/help" className="inline-flex min-h-11 items-center gap-1 font-medium text-action-700 hover:underline">
          {hi ? 'सहायता और समर्थन' : 'Help & support'} <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

function HomeCoinsSummary({ wallet }: { wallet: WalletSummary | null }) {
  if (!wallet) return null;
  return (
    <CoinsBalanceCard
      limitPaise={wallet.creditLimitPaise}
      outstandingPaise={wallet.outstandingPaise}
      title="Your coins"
    />
  );
}

function HomeEmptyState({ icon: Icon, title, body, href, linkLabel }: { icon: typeof Package; title: string; body: string; href: string; linkLabel: string }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:p-5">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-50 text-slate-500">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        <p className="mt-1 text-xs leading-5 text-slate-500">{body}</p>
        <Link href={href} className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded text-xs font-semibold text-action-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-500">
          {linkLabel} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
