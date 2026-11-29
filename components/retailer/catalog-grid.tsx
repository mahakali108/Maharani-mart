'use client';

import { useMemo } from 'react';
import { ProductCard, type ProductCardProps } from '@/components/retailer/product-card';
import { InfiniteScrollStatus, useInfiniteList } from '@/components/ui/infinite-scroll';

/**
 * The catalog product grid with infinite scroll.
 *
 * The scrolling state machine is unchanged from the previous grid: this
 * component still OWNS its rows so it can append data rather than pre-rendered
 * markup, which is what keeps the append-only, no-layout-jump behaviour every
 * other list in the app has.
 *
 * There is deliberately no fixed strip along the bottom: the parent supplies any
 * sticky bar itself, so the grid never reserves a band that nothing fills. With
 * that space freed the grid takes one more column from `xl` upward.
 */
export function CatalogGrid({
  cards,
  loader,
  initialCursor,
  initialHasMore,
  resetKey,
}: {
  cards: ProductCardProps[];
  /** Server Action returning the next batch; omit for a fixed grid. */
  loader?: (cursor: string | null) => Promise<{ items: ProductCardProps[]; nextCursor: string | null }>;
  initialCursor?: string | null;
  initialHasMore?: boolean;
  resetKey?: string;
}) {
  const list = useInfiniteList<ProductCardProps>({
    loader: loader ?? (async () => ({ items: [], nextCursor: null })),
    initialCursor,
    initialHasMore,
    resetKey,
  });

  // De-duplicate on id: a product re-priced between batches must not be painted
  // twice, and React needs a stable key for the append.
  const gridCards = useMemo(() => {
    const merged = [...cards];
    const seen = new Set(merged.map((card) => card.id));
    for (const card of list.items) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      merged.push(card);
    }
    return merged;
  }, [cards, list.items]);

  return (
    <section aria-label="Products" className="space-y-4">
      <div className="grid grid-cols-2 items-stretch gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5">
        {gridCards.map((card) => (
          <ProductCard key={card.id} {...card} />
        ))}
      </div>
      {/* The grid owns its list state (it is not inside a provider), so the
          status strip is handed that state explicitly — otherwise it would read
          an empty context and render neither the spinner nor the end line. */}
      <InfiniteScrollStatus state={list} endLabel="No more products" loadingLabel="Loading more products…" />
    </section>
  );
}
