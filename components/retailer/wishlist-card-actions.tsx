'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, ShoppingCart, Trash2 } from 'lucide-react';
import { addToCartAction } from '@/lib/retailer/cart-actions';
import { toggleFavoriteAction } from '@/lib/retailer/favorite-actions';
import { useAppPreferences } from '@/components/preferences/app-preferences-provider';

export function WishlistCardActions({
  productId,
  packId,
  moq,
  canOrder,
}: {
  productId: string;
  packId: string | null;
  moq: number;
  canOrder: boolean;
}) {
  const router = useRouter();
  const { t } = useAppPreferences();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const handleMoveToCart = () => {
    if (!packId || !canOrder) return;
    setError(null);
    startTransition(async () => {
      const added = await addToCartAction(packId, Math.max(1, moq));
      if (added && 'error' in added && added.error) {
        setError(added.error);
        return;
      }
      await toggleFavoriteAction(productId);
      router.refresh();
    });
  };

  const handleRemove = () => {
    setError(null);
    startTransition(async () => {
      await toggleFavoriteAction(productId);
      router.refresh();
    });
  };

  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        {packId && canOrder ? (
          <button
            type="button"
            disabled={isPending}
            onClick={handleMoveToCart}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-primary-600 bg-primary-50 px-2.5 text-[11px] font-semibold text-primary-700 transition hover:bg-primary-100 disabled:opacity-60"
          >
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{t.wishlist.moveToCart}</span>
          </button>
        ) : null}
        <button
          type="button"
          disabled={isPending}
          onClick={handleRemove}
          aria-label={t.wishlist.remove}
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition hover:border-primary-600 hover:text-primary-600 disabled:opacity-60"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span className={!packId || !canOrder ? 'inline' : 'sr-only sm:not-sr-only'}>
            {t.wishlist.remove}
          </span>
        </button>
      </div>
      {error ? <p className="text-[11px] font-medium text-error-700">{error}</p> : null}
    </div>
  );
}
