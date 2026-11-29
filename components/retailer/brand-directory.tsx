'use client';

import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { BrandCard, type BrandCardData } from '@/components/retailer/brand-card';
import { filterBrandsByName } from '@/lib/retailer/brand-showcase';

/**
 * The full brand directory: instant client-side search over the brands the
 * server already sent.
 *
 * Search is local on purpose — the list is bounded (one page of active brands)
 * and a shopkeeper typing a brand name should not wait for a round trip. The
 * count is shown live so a filtered list never looks like the whole catalogue.
 *
 * `initialQuery` comes from `?q=` so a shared or reloaded link keeps the search.
 */
export function BrandDirectory({ brands, initialQuery = '' }: { brands: BrandCardData[]; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const visibleBrands = useMemo(() => filterBrandsByName(brands, query), [brands, query]);
  const searching = query.trim().length > 0;

  return (
    <div className="space-y-3">
      <label className="relative block">
        <span className="sr-only">Search brands</span>
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search brands by name"
          autoComplete="off"
          className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-11 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-primary-300 focus:ring-4 focus:ring-primary-50"
        />
        {searching ? (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear brand search"
            className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-50 hover:text-slate-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </label>

      <p className="text-[11px] text-slate-500" role="status" aria-live="polite">
        {searching
          ? `${visibleBrands.length} brand${visibleBrands.length === 1 ? '' : 's'} matching “${query.trim()}”`
          : `${visibleBrands.length} brand${visibleBrands.length === 1 ? '' : 's'}`}
      </p>

      {visibleBrands.length > 0 ? (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-3 xl:grid-cols-4">
          {visibleBrands.map((brand) => (
            <BrandCard key={brand.id} brand={brand} />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-5 py-14 text-center">
          <p className="text-sm font-bold text-slate-800">No matching brand</p>
          <p className="mt-1 text-xs text-slate-500">Try a shorter brand name or browse all brands.</p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-4 inline-flex min-h-11 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition hover:border-primary-200 hover:text-primary-600"
          >
            Show all brands
          </button>
        </div>
      )}
    </div>
  );
}
