'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  BookmarkPlus,
  Boxes,
  CircleAlert,
  Heart,
  ImageOff,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  updateCartQuantityAction,
  removeCartItemAction,
} from '@/lib/retailer/cart-actions';
import { saveCartItemForLaterAction } from '@/lib/retailer/saved-cart-actions';
import { toggleFavoriteAction } from '@/lib/retailer/favorite-actions';
import { calcDiscountPercent, calcSavings, formatInr } from '@/lib/retailer/format';
import { suggestedQuantities, type PricingTier } from '@/lib/retailer/case-pricing';
import { calculateRetailerPiecePrice } from '@/lib/retailer/retailer-pricing';
import { RetailerLineBreakdown } from '@/components/retailer/pricing-schedule';
import { QtyStepper } from '@/components/retailer/qty-stepper';
import { QuantitySheet } from '@/components/retailer/quantity-sheet';
import { quantityTriggerLabel } from '@/components/retailer/quantity-sheet';
import { StoredImage } from '@/components/media/stored-image';
import { cn } from '@/lib/utils/cn';
import { buildCanonicalProductName } from '@/lib/retailer/product-name';

/**
 * One cart line. The quantity is a PIECE count (0026): the retailer may order
 * 6, 12, 46, 92… pcs — any whole number. Every number on this row comes from
 * `calculateRetailerPiecePrice` — the same function the server runs when the
 * order is written — so the cart can never advertise a price the checkout will
 * not honour. Editing still posts only (cartItemId, pieces). No case price,
 * no units-per-case requirement and no case breakdown is ever shown.
 */
export function CartItemRow({
  id,
  productId,
  productName,
  brandName,
  packName,
  imageUrl,
  quantity,
  gstPercent,
  moq,
  mrp,
  unitsPerCase = 1,
  derivedPiecePrice,
  tiers,
  allowLoosePieces = true,
  isUnavailable,
  isFavorite = false,
}: {
  id: string;
  productId?: string;
  productName: string;
  brandName?: string | null;
  packName: string;
  imageUrl?: string;
  quantity: number;
  gstPercent: number;
  moq: number;
  mrp?: number | null;
  unitsPerCase?: number;
  /** Server-resolved per-piece fallback (never the internal case price). */
  derivedPiecePrice?: number | null;
  tiers?: PricingTier[];
  allowLoosePieces?: boolean;
  isUnavailable: boolean;
  isFavorite?: boolean;
}) {
  const router = useRouter();
  const [localQty, setLocalQty] = useState(quantity);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [favorite, setFavorite] = useState(isFavorite);
  // The same chooser the product page uses, in `update` mode: it SETS this line
  // to an exact quantity and shows the ladder before doing so. The stepper stays
  // for ±1 nudges; the sheet is for "what would 40 cost me?".
  const [sheetOpen, setSheetOpen] = useState(false);

  const canonicalName = buildCanonicalProductName({
    brandName: brandName ?? null,
    productName,
    packName,
  });

  // Retailer piece pricing: quantity Q is billed at Q × (applicable tier rate).
  // No internal case price is carried to the client; the server-supplied
  // per-piece fallback covers variants that have no configured selling tiers.
  const pricing = calculateRetailerPiecePrice({
    quantity: localQty,
    unitsPerCase,
    casePrice: 0,
    tiers: tiers ?? [],
    gstPercent,
    moq,
    derivedPiecePrice: derivedPiecePrice ?? undefined,
  });
  const suggestions = suggestedQuantities({ unitsPerCase, moq, tiers, allowLoosePieces });
  const displayTotal = pricing.lineTotal;
  const displayPiecePrice = pricing.unitPrice;
  const lineSavings = calcSavings(mrp, displayPiecePrice, pricing.quantity);
  const discountPercent = calcDiscountPercent(mrp, displayPiecePrice);
  const isDirty = localQty !== quantity;

  function commitQuantity(next: number) {
    // Mirrors the server rule locally (whole pieces, at or above MOQ, no
    // unpriced loose remainder) purely for responsiveness; the server action remains
    // authoritative, and any rejection is shown below and the input reverted.
    const validQuantity = Math.max(moq, Math.round(next) || moq);
    setLocalQty(validQuantity);
    setError(null);
    startTransition(async () => {
      const result = await updateCartQuantityAction(id, validQuantity);
      if ('error' in result) {
        setError(result.error ?? 'Could not update quantity.');
        setLocalQty(quantity);
      } else {
        router.refresh();
      }
    });
  }

  function handleSaveLineForLater() {
    setError(null);
    startTransition(async () => {
      const result = await saveCartItemForLaterAction(id);
      if ('error' in result && result.error) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  function handleRemove() {
    setError(null);
    startTransition(async () => {
      const result = await removeCartItemAction(id);
      if ('error' in result) setError(result.error ?? 'Could not remove this item.');
      else router.refresh();
    });
  }

  function handleSaveForLater() {
    if (!productId) return;
    startTransition(async () => {
      const result = await toggleFavoriteAction(productId);
      if ('success' in result) setFavorite(result.isFavorite);
    });
  }

  return (
    <article
      className={cn(
        'relative grid grid-cols-1 gap-3 rounded-2xl border bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:gap-4 sm:p-4',
        'md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center md:gap-5 md:px-5',
        isUnavailable ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200'
      )}
    >
      {isPending ? (
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 overflow-hidden rounded-t-2xl bg-primary-100"
        >
          <span className="block h-full w-1/2 animate-pulse bg-primary-600" />
        </div>
      ) : null}

      {/* Cell A — image + product information */}
      <div className="flex min-w-0 gap-3 sm:gap-4">
        <div
          className={cn(
            'relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-ivory-50 ring-1 ring-slate-100 sm:h-24 sm:w-24',
            isUnavailable && 'opacity-70'
          )}
        >
          <StoredImage
            src={imageUrl}
            alt={canonicalName}
            fill
            size="thumb"
            sizes="(max-width: 640px) 80px, 96px"
            className="object-contain p-1.5"
            unoptimized
            fallback={(
              <div
                role="img"
                aria-label={`${canonicalName} image unavailable`}
                className="absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-1 bg-ivory-50 text-slate-600"
              >
                <ImageOff className="h-6 w-6" aria-hidden="true" />
                <span className="text-center text-[8px] font-semibold leading-3">Image unavailable</span>
                <span className="sr-only">No product image available</span>
              </div>
            )}
          />
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 break-words text-xs font-bold leading-4 text-slate-900 sm:text-sm sm:leading-5">
            {canonicalName}
          </h3>

          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] font-medium text-slate-500 sm:text-[11px]">
            {brandName ? (
              <span className="font-semibold uppercase tracking-wide text-slate-600">{brandName}</span>
            ) : null}
            {brandName && packName ? <span aria-hidden="true">·</span> : null}
            {packName ? <span className="truncate">{packName}</span> : null}
          </p>

          <p className="mt-1.5 flex items-center gap-1 text-[10px] font-medium text-slate-500">
            <Boxes className="h-3 w-3 shrink-0 text-slate-600" aria-hidden="true" />
            Sold by piece · min {moq} pc{moq === 1 ? '' : 's'}
          </p>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-600">
              GST {gstPercent}%
            </span>
            {isUnavailable ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">
                <CircleAlert className="h-3 w-3" aria-hidden="true" /> Unavailable
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md bg-mint-50 px-1.5 py-0.5 text-[9px] font-bold text-mint-700">
                <span className="h-1.5 w-1.5 rounded-full bg-mint-500" aria-hidden="true" /> Available
              </span>
            )}
          </div>

          {/* Desktop price block */}
          <div className="mt-2.5 hidden flex-wrap items-baseline gap-x-2 gap-y-1 md:flex">
            <p className="text-lg font-semibold tracking-tight text-primary-600">
              {formatInr(displayPiecePrice)} <span className="text-[10px] font-medium text-slate-600">/pc</span>
            </p>
            {mrp != null && mrp > displayPiecePrice ? (
              <p className="text-[11px] text-slate-600 line-through">MRP {formatInr(mrp)}</p>
            ) : null}
            {lineSavings > 0 ? (
              <p className="text-[11px] font-semibold text-mint-700">Save {formatInr(lineSavings)}</p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Cell B — mobile price row */}
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 md:hidden">
        <p className="text-base font-semibold tracking-tight text-primary-600">
          {formatInr(displayPiecePrice)} <span className="text-[10px] font-medium text-slate-600">/pc</span>
        </p>
        {discountPercent > 0 ? (
          <span className="rounded-md bg-mint-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
            {discountPercent}% off
          </span>
        ) : null}
        {mrp != null && mrp > displayPiecePrice ? (
          <p className="text-[10px] text-slate-600 line-through">MRP {formatInr(mrp)}</p>
        ) : null}
        {lineSavings > 0 ? (
          <p className="text-[10px] font-semibold text-mint-700">You save {formatInr(lineSavings)}</p>
        ) : null}
      </div>

      {/* Cell C — quantity in pieces + line total */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 md:flex-col md:items-end md:gap-3 md:border-0 md:pt-0">
        <div>
          <p className="mb-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-600">Quantity (pcs)</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <QtyStepper
              value={localQty}
              min={moq}
              disabled={isPending || isUnavailable}
              onChange={commitQuantity}
              label={`${productName} quantity in pieces`}
            />
            {suggestions.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1">
                {suggestions.map((value) => (
                  <button
                    key={value}
                    type="button"
                    disabled={isPending || isUnavailable}
                    onClick={() => commitQuantity(value)}
                    aria-pressed={localQty === value}
                    className={cn(
                      'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border px-2 text-[10px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:opacity-50',
                      localQty === value
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-400 bg-white text-slate-600 hover:border-primary-500 hover:text-primary-700'
                    )}
                  >
                    {value} pc{value === 1 ? '' : 's'}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            disabled={isPending || isUnavailable}
            aria-label={quantityTriggerLabel(canonicalName)}
            className="mt-1.5 inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-[11px] font-bold text-primary-700 underline-offset-2 transition hover:underline disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
          >
            Change quantity
          </button>
          {isDirty ? (
            <p className="mt-1 text-[9px] font-semibold text-slate-600">
              {pricing.orderable
                ? `Updating to ${localQty} pcs · ${formatInr(displayTotal)}`
                : 'Not available yet'}
            </p>
          ) : null}
        </div>
        <div className="text-right">
          <p className="text-[9px] font-medium uppercase tracking-wider text-slate-600">Line total (incl. GST)</p>
          <p className="mt-0.5 text-lg font-semibold tracking-tight text-primary-600 sm:text-lg">{formatInr(displayTotal)}</p>
          <p className="text-[9px] text-slate-600">
            {pricing.quantity} pc{pricing.quantity === 1 ? '' : 's'} × {formatInr(displayPiecePrice)} · GST {gstPercent}% included
          </p>
        </div>
      </div>

      {/* Cell D — the exact piece breakdown (same engine, one layout) */}
      <div className="md:col-span-3">
        <RetailerLineBreakdown pricing={pricing} />
      </div>

      {/* Cell E — actions */}
      <div className="flex items-center justify-between gap-2 md:col-span-3 md:flex-row-reverse md:items-center">
        <button
          type="button"
          onClick={handleSaveLineForLater}
          disabled={isPending}
          className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-xl px-3 text-[11px] font-bold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:opacity-50"
          aria-label={`Save ${productName} for later`}
        >
          <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Save for later</span>
        </button>
        <button
          type="button"
          onClick={handleRemove}
          disabled={isPending}
          className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-xl px-3 text-[11px] font-bold text-slate-500 transition hover:bg-primary-50 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:opacity-50"
          aria-label={`Remove ${productName} from cart`}
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          )}
          Remove
        </button>
        {productId ? (
          <button
            type="button"
            onClick={handleSaveForLater}
            disabled={isPending}
            className={cn(
              'inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-xl px-3 text-[11px] font-bold transition',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600',
              favorite ? 'text-primary-600' : 'text-slate-500 hover:bg-primary-50 hover:text-primary-600',
              'disabled:opacity-50'
            )}
            aria-label={favorite ? `Remove ${productName} from favourites` : `Save ${productName} for later`}
            aria-pressed={favorite}
          >
            <Heart
              className={cn('h-4 w-4', favorite && 'fill-primary-600 text-primary-600')}
              aria-hidden="true"
            />
            {favorite ? 'Saved' : 'Save for later'}
          </button>
        ) : (
          <span />
        )}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-primary-200 bg-primary-50 px-3 py-2 text-[10px] font-medium text-primary-700 md:col-span-3"
        >
          {error}
        </p>
      ) : null}

      {sheetOpen ? (
        <QuantitySheet
          open
          mode="update"
          onClose={() => setSheetOpen(false)}
          productName={canonicalName}
          brandName={brandName ?? undefined}
          gstPercent={gstPercent}
          pack={{
            id,
            pack_name: packName,
            units_per_case: unitsPerCase,
            mrp: mrp ?? null,
            moq,
            derivedPiecePrice: derivedPiecePrice ?? pricing.unitPrice,
            tiers: tiers ?? [],
            // A cart line carries no stock count; the server re-checks it.
            stockAvailable: null,
            inCartQuantity: localQty,
            cartItemId: id,
            imageUrl: imageUrl ?? null,
          }}
          onAdded={(next) => {
            // The sheet already wrote the exact quantity through
            // updateCartQuantityAction; mirror it locally so the row agrees with
            // the server the moment the sheet closes.
            setLocalQty(next);
            setError(null);
            setSheetOpen(false);
            router.refresh();
          }}
        />
      ) : null}
    </article>
  );
}
