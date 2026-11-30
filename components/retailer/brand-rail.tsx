import Link from 'next/link';
import { ArrowRight, BadgeCheck, Sparkles } from 'lucide-react';
import { StoredImage } from '@/components/media/stored-image';
import type { BrandCardModel } from '@/lib/retailer/brand-showcase';
import { cn } from '@/lib/utils/cn';

/**
 * A horizontal, touch-friendly brand rail for the premium showcase.
 *
 * The container scrolls with snap points, so a phone flicks through it naturally
 * while a desktop user sees the first few cards and can still scroll. Cards keep
 * a fixed width so the artwork boxes line up — the "ragged" look the plain grid
 * produced on long brand names.
 *
 * A brand with no uploaded logo shows its OWN initials in a lavender tile. That
 * is the brand's name rendered as text, never a substitute logo.
 */
export function BrandRail({
  brands,
  eyebrow,
  title,
  href = '/retailer/brands',
  linkLabel = 'View all brands',
  ariaLabel,
}: {
  brands: BrandCardModel[];
  eyebrow?: string;
  title?: string;
  href?: string;
  linkLabel?: string;
  ariaLabel?: string;
}) {
  if (brands.length === 0) return null;

  return (
    <section aria-label={ariaLabel ?? title ?? 'Brands'} className="min-w-0 space-y-3">
      {title ? (
        <div className="flex items-end justify-between gap-3 px-0.5">
          <div className="min-w-0">
            {eyebrow ? (
              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-primary-600">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                {eyebrow}
              </p>
            ) : null}
            <h2 className="mt-0.5 truncate text-base font-bold text-slate-900 sm:text-lg">{title}</h2>
          </div>
          <Link
            href={href}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-1 text-xs font-bold text-primary-700 transition hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
          >
            {linkLabel}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : null}

      <ul
        className="-mx-1 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-3"
        role="list"
      >
        {brands.map((brand) => (
          <li key={brand.id} className="w-[8.25rem] shrink-0 snap-start sm:w-[9.5rem]">
            <Link
              href={`/retailer/brands/${brand.id}`}
              className="group flex h-full min-h-[8.5rem] flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition duration-200 motion-safe:hover:-translate-y-0.5 hover:border-primary-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
            >
              <span className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-lavender-200 bg-lavender-50 sm:h-[4.5rem] sm:w-[4.5rem]">
                {brand.logoUrl ? (
                  <StoredImage
                    src={brand.logoUrl}
                    alt={`${brand.name} logo`}
                    fill
                    sizes="72px"
                    fallback={<span className="text-base font-black tracking-tight text-lavender-700">{brand.monogram}</span>}
                    className="object-contain p-2"
                  />
                ) : (
                  <span className="text-base font-black tracking-tight text-lavender-700">{brand.monogram}</span>
                )}
                {brand.featured ? (
                  <span
                    className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white/95 text-primary-600 shadow-sm"
                    title="Featured brand"
                  >
                    <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                    <span className="sr-only">Featured brand</span>
                  </span>
                ) : null}
              </span>
              <span className="line-clamp-2 min-w-0 break-words text-[11px] font-semibold leading-4 text-slate-900 sm:text-xs">
                {brand.name}
              </span>
              {brand.promoHeadline ? (
                <span className="line-clamp-2 text-[9px] leading-3 text-primary-600">{brand.promoHeadline}</span>
              ) : brand.productCount !== null ? (
                <span className={cn('text-[9px] font-medium text-slate-500')}>
                  {brand.productCount} product{brand.productCount === 1 ? '' : 's'}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
