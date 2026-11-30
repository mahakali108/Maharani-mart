'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ArrowDownWideNarrow } from 'lucide-react';
import { BRAND_SORTS, type BrandSort } from '@/lib/retailer/brand-showcase';
import { cn } from '@/lib/utils/cn';

/**
 * Sort control for a brand's product list.
 *
 * Each option is a real link carrying `?sort=`, so the ordering survives a
 * reload, a share and the infinite-scroll batches that follow (they are ordered
 * with the same comparator). There is no client-only "selected" state that the
 * server does not know about.
 *
 * `price-low` / `price-high` / `discount` sort only products that HAVE a
 * resolvable retailer price; unpriced products are always placed last rather
 * than pretending to be the cheapest.
 */
export function BrandProductToolbar({ brandId, sort, count }: { brandId: string; sort: BrandSort; count?: number }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function hrefFor(value: BrandSort): string {
    const next = new URLSearchParams(searchParams.toString());
    if (value === 'recommended') next.delete('sort');
    else next.set('sort', value);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  }

  return (
    <div className="flex flex-wrap items-center gap-2" data-brand-id={brandId}>
      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
        <ArrowDownWideNarrow className="h-3.5 w-3.5" aria-hidden="true" /> Sort
      </span>
      <ul className="flex flex-wrap gap-1.5" role="list">
        {BRAND_SORTS.map((option) => {
          const active = option.value === sort;
          return (
            <li key={option.value}>
              <Link
                href={hrefFor(option.value)}
                scroll={false}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'inline-flex min-h-9 items-center rounded-full border px-3 text-[11px] font-semibold transition',
                  active
                    ? 'border-primary-600 bg-primary-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-primary-200 hover:text-primary-700'
                )}
              >
                {option.label}
              </Link>
            </li>
          );
        })}
      </ul>
      {typeof count === 'number' ? <span className="sr-only">{count} products loaded</span> : null}
    </div>
  );
}
