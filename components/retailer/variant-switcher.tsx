import Link from 'next/link';
import { Check, CircleAlert, Tag } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { formatInr } from '@/lib/retailer/format';
import type { VariantSwitcherItem, VariantSwitcherModel } from '@/lib/retailer/variants';

/**
 * Size / variant selector on the retailer product detail page.
 *
 * Rendered as real <Link> navigation to each variant's own route
 * (/retailer/catalog/<packId>) — NOT local state — so the URL always
 * identifies the selected variant and browser/app back navigation works
 * naturally. It is a Server Component: no client JS, no hydration cost.
 *
 * Each card shows only REAL data supplied by the page:
 *   - the dynamic size label the admin typed (30g / 750g / 2kg / anything)
 *   - the GST-inclusive per-piece selling price derived from the pack's
 *     case_price (the source of truth) and its own units_per_case
 *   - the printed MRP + genuine saving %, only when an MRP exists and is
 *     actually higher
 *   - an OFFER badge only when a real active scheme row exists
 *   - a BEST VALUE badge only when one size is genuinely cheaper per piece
 *   - the simple server-resolved status for this exact pack (In Stock or
 *     Out of Stock; exact counts are not sent to retailer-facing pages)
 *
 * Layout: a horizontally scrolling, snap-aligned row on mobile; a wrapped
 * grid from `sm` up. When a product has many sizes only the first
 * VISIBLE_LIMIT render inline and the rest live in a CSS-only
 * <details> "View all sizes" disclosure — accessible and JS-free.
 */

/** Sizes rendered before the "View all sizes" disclosure kicks in. */
export const VISIBLE_LIMIT = 6;

function VariantCard({ variant }: { variant: VariantSwitcherItem }) {
  const { pricing } = variant;

  const body = (
    <>
      <span className="flex items-center justify-between gap-1">
        <span
          className={cn(
            'truncate text-sm font-extrabold leading-none',
            variant.isSelected ? 'text-primary-700' : 'text-slate-900'
          )}
        >
          {variant.label}
        </span>
        {variant.isSelected ? (
          <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-primary-600 px-1.5 py-0.5 text-[8px] font-bold uppercase leading-none tracking-wide text-white">
            <Check className="h-2.5 w-2.5" aria-hidden="true" /> Viewing
          </span>
        ) : (
          <span className="sr-only">(currently viewing)</span>
        )}
      </span>

      {pricing ? (
        <>
          <span
            className={cn(
              'mt-1.5 block text-[13px] font-bold leading-none',
              variant.isSelected ? 'text-primary-700' : 'text-slate-900'
            )}
          >
            {formatInr(pricing.piecePrice)}
            <span
              className={cn(
                'text-[10px] font-semibold',
                variant.isSelected ? 'text-primary-600' : 'text-slate-500'
              )}
            >
              /pc
            </span>
          </span>
          {pricing.mrp !== null && pricing.discountPercent > 0 ? (
            <span className="mt-1 flex items-center gap-1 text-[10px] font-semibold leading-none">
              <span className={cn('line-through', variant.isSelected ? 'text-primary-600' : 'text-slate-600')}>
                {formatInr(pricing.mrp)}
              </span>
              <span className="text-mint-700">{pricing.discountPercent}% off</span>
            </span>
          ) : null}
          <span
            className={cn(
              'mt-1 block truncate text-[10px] font-medium leading-none',
              variant.isSelected ? 'text-primary-600' : 'text-slate-600'
            )}
          >
            {pricing.tierSummary ? `Slabs ${pricing.tierSummary}` : 'Single rate per piece'}
          </span>
        </>
      ) : null}

      {variant.availability !== 'unknown' ? (
        <span className={cn(
          'mt-1.5 block text-[10px] font-bold leading-none',
          variant.availability === 'in_stock' ? 'text-mint-800' : 'text-slate-700'
        )}>
          {variant.availability === 'in_stock' ? 'In Stock' : 'Out of Stock'}
        </span>
      ) : null}

      {variant.isBestValue || pricing?.hasOffer ? (
        <span className="mt-1.5 flex flex-wrap gap-1">
          {variant.isBestValue ? (
            <span
              className={cn(
                'rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide',
                variant.isSelected ? 'bg-primary-100 text-primary-700' : 'bg-mint-50 text-mint-700'
              )}
            >
              Best value
            </span>
          ) : null}
          {pricing?.hasOffer ? (
            <span
              className={cn(
                'flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide',
                variant.isSelected ? 'bg-amber-100 text-amber-800' : 'bg-amber-50 text-amber-700'
              )}
            >
              <Tag className="h-2.5 w-2.5" aria-hidden="true" /> Offer
            </span>
          ) : null}
        </span>
      ) : null}
    </>
  );

  if (!variant.isAvailable) {
    return (
      <span
        aria-disabled="true"
        title="This size is currently unavailable"
        className="flex w-[7.75rem] shrink-0 cursor-not-allowed snap-start flex-col rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-2 text-slate-600 sm:w-auto"
      >
        <span className="flex items-center justify-between gap-1">
          <span className="text-sm font-extrabold leading-none">{variant.label}</span>
          <CircleAlert className="h-3 w-3" aria-hidden="true" />
        </span>
        <span className="mt-1.5 block text-[10px] font-semibold leading-none">Unavailable</span>
        <span className="sr-only"> — this size cannot be ordered right now</span>
      </span>
    );
  }

  return (
    <Link
      href={variant.href}
      aria-current={variant.isSelected ? 'true' : undefined}
      className={cn(
        'flex min-h-11 w-[7.75rem] shrink-0 snap-start flex-col rounded-2xl border p-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 sm:w-auto',
        variant.isSelected
          ? 'border-primary-600 bg-primary-50/60 shadow-sm ring-2 ring-primary-100'
          : 'border-slate-400 bg-white hover:border-primary-600 hover:bg-primary-50/40'
      )}
    >
      {body}
    </Link>
  );
}

export function VariantSwitcher({
  model,
  productName,
}: {
  model: VariantSwitcherModel;
  productName: string;
}) {
  if (model.variants.length === 0) return null;

  // Single size: no "Choose size" wall — one compact Pack line. The price,
  // MRP, slabs and quantity card on this page already describe this size.
  if (model.variants.length === 1) {
    const only = model.variants[0] ?? null;
    if (!only) return null;
    return (
      <div className="mt-3 border-t border-slate-100 pt-3">
        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-600">Pack</p>
        {only.isAvailable ? (
          <p className="mt-1 text-sm font-extrabold text-slate-900">{only.label}</p>
        ) : (
          <p role="status" className="mt-1 text-[11px] font-semibold text-amber-700">
            {only.label} — currently unavailable.
          </p>
        )}
      </div>
    );
  }

  const inline = model.variants.slice(0, VISIBLE_LIMIT);
  const overflow = model.variants.slice(VISIBLE_LIMIT);

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-600">
          Choose size
          <span className="ml-1.5 font-medium normal-case tracking-normal text-slate-600">
            — tax treatment pending verification
          </span>
        </p>
        <p className="text-[10px] font-semibold text-slate-600">
          {model.variants.length} size{model.variants.length === 1 ? '' : 's'}
        </p>
      </div>

      <div
        className="-mx-1 mt-2 flex snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(7.75rem,1fr))] sm:overflow-visible sm:px-0"
        role="group"
        aria-label={`${productName} sizes`}
      >
        {inline.map((variant) => (
          <VariantCard key={variant.packId} variant={variant} />
        ))}
      </div>

      {overflow.length > 0 ? (
        <details className="group mt-2">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-xl border border-slate-400 px-3 py-2 text-[11px] font-bold text-slate-600 transition hover:border-primary-600 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600">
            <span className="group-open:hidden">View all {model.variants.length} sizes</span>
            <span className="hidden group-open:inline">Show fewer sizes</span>
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(7.75rem,1fr))]">
            {overflow.map((variant) => (
              <VariantCard key={variant.packId} variant={variant} />
            ))}
          </div>
        </details>
      ) : null}

      {!model.hasSelectableVariants ? (
        <p role="status" className="mt-2 text-[11px] font-semibold text-amber-700">
          No sizes are currently available for this product.
        </p>
      ) : null}
    </div>
  );
}
