'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Loader2,
  Minus,
  PackageCheck,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  addToCartAction,
  buyNowAction,
  removeCartItemAction,
  updateCartQuantityAction,
} from '@/lib/retailer/cart-actions';
import {
  formatInr,
} from '@/lib/retailer/format';
import {
  suggestedQuantities,
  type PricingTier,
} from '@/lib/retailer/case-pricing';
import { calculateRetailerPiecePrice, type RetailerPiecePricing } from '@/lib/retailer/retailer-pricing';
import { RetailerLineBreakdown } from '@/components/retailer/pricing-schedule';
import { QuantitySheet, quantityTriggerLabel } from '@/components/retailer/quantity-sheet';
import { buildQuantityOfferSummary, quantityRangeLabel } from '@/lib/retailer/quantity-offers';
import { cn } from '@/lib/utils/cn';

export interface MultiPricePack {
  id: string;
  pack_name: string;
  units_per_case: number;
  base_price: number;
  ptr: number | null;
  mrp: number | null;
  /** Minimum order quantity in PIECES. */
  moq: number;
  /** GST-inclusive retail per-piece rate (deepest selling tier, derived). */
  unitPrice: number;
  /**
   * Server-resolved GST-inclusive per-piece fallback used when this pack has no
   * configured selling tiers. Never the internal case price.
   */
  derivedPiecePrice: number;
  /** This exact pack's retail piece selling tiers (plus any legacy slab). */
  tiers: PricingTier[];
  /** false = the pack is only sold in whole cases. */
  allowLoosePieces?: boolean;
  /** Pieces already sitting in the cart for this pack. */
  initialQuantity?: number;
  cartItemId?: string | null;
}

export interface CartSummaryData {
  itemCount: number;
  grandTotal: number;
  savings: number;
}

export interface PackSelectorProps {
  packs: MultiPricePack[];
  gstPercent: number;
  productName?: string;
  cartSummary?: CartSummaryData | null;
  /** Pack currently selected via the size/variant switcher (visual highlight only). */
  selectedPackId?: string | null;
}

/**
 * The retailer's quantity + add-to-cart surface for every pack of a product.
 *
 * Quantities are entered in PIECES — 6, 10, 25, 40, 46, 85 — and the price
 * shown for each of them comes from `calculateRetailerPiecePrice`, the same
 * pure function the server quote runs before an order is written. Nothing here
 * is a second implementation of the pricing rule, and nothing here is trusted:
 * the action only ever submits (packId, pieces).
 *
 * Layout: ONE full purchase card for the selected variant (stepper, live
 * price, Add/Update + the single buy-now CTA). Other sizes collapse to slim rows
 * with their own stepper + add/update, so multi-size ordering still works
 * without repeating the slabs, MRP or breakdown on every card.
 */
export function PackSelector({
  packs,
  gstPercent,
  productName = 'Product',
  cartSummary,
  selectedPackId = null,
}: PackSelectorProps) {
  const router = useRouter();

  // Local quantity in PIECES for every pack (key: pack.id)
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const pack of packs) {
      initial[pack.id] = pack.initialQuantity ?? 0;
    }
    return initial;
  });

  // Track what is currently confirmed in the cart (key: pack.id)
  const [inCartMap, setInCartMap] = useState<Record<string, { quantity: number; cartItemId: string | null }>>(() => {
    const initial: Record<string, { quantity: number; cartItemId: string | null }> = {};
    for (const pack of packs) {
      initial[pack.id] = {
        quantity: pack.initialQuantity ?? 0,
        cartItemId: pack.cartItemId ?? null,
      };
    }
    return initial;
  });

  // Active pending pack ID ('all' for batch action, 'buynow' for 1-click)
  const [pendingPackId, setPendingPackId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  /**
   * The quantity chooser: WHICH pack, at WHICH quantity, and whether it is a new
   * line or an adjustment of one already in the cart. One sheet at a time, so
   * there is never a second authoritative quantity editor on the page.
   */
  const [sheet, setSheet] = useState<{
    pack: MultiPricePack;
    qty: number;
    mode: 'add' | 'update';
    cartItemId: string | null;
    inCartQuantity: number;
  } | null>(null);

  // Inline feedback state
  const [packErrors, setPackErrors] = useState<Record<string, string | null>>({});
  const [packSuccess, setPackSuccess] = useState<Record<string, string | null>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  /**
   * The ONE pricing call for a pack + quantity: quantity Q is billed at
   * Q × (the applicable per-piece tier rate). Includes the orderability verdict
   * (MOQ, unwhole quantity, invalid pack). No case/loose split.
   */
  function pricingFor(pack: MultiPricePack, qty: number): RetailerPiecePricing {
    return calculateRetailerPiecePrice({
      quantity: qty,
      unitsPerCase: pack.units_per_case,
      casePrice: 0,
      tiers: pack.tiers,
      gstPercent,
      moq: pack.moq,
      derivedPiecePrice: pack.derivedPiecePrice,
    });
  }

  /**
   * Everything the ladder and the chooser need about "this pack at this
   * quantity", from the ONE summary call that owns the arithmetic.
   */
  function quoteFor(pack: MultiPricePack, qty: number) {
    return buildQuantityOfferSummary({
      quantity: qty,
      tiers: pack.tiers,
      unitsPerCase: pack.units_per_case,
      derivedPiecePrice: pack.derivedPiecePrice,
      gstPercent,
      moq: pack.moq,
      mrp: pack.mrp,
    });
  }

  /**
   * Open the chooser. `qty` seeds the picker (a tapped ladder step, or the
   * quantity already on the line); `mode` decides whether the sheet ADDS a line
   * or SETS an existing one exactly.
   */
  function openSheet(entry: {
    pack: MultiPricePack;
    qty: number;
    mode: 'add' | 'update';
    cartItemId: string | null;
    inCartQuantity: number;
  }) {
    setGeneralError(null);
    setSheet(entry);
  }

  // The purchase card always belongs to exactly one pack: the switcher's
  // selection, or the first pack when the selection does not match (which
  // keeps the single buy-now CTA reachable in every state).
  const effectiveSelectedId = packs.some((pack) => pack.id === selectedPackId)
    ? selectedPackId
    : (packs[0]?.id ?? null);

  function setQuantity(pack: MultiPricePack, next: number) {
    setGeneralError(null);
    setPackErrors((prev) => ({ ...prev, [pack.id]: null }));
    setPackSuccess((prev) => ({ ...prev, [pack.id]: null }));
    setQuantities((prev) => ({ ...prev, [pack.id]: Math.max(0, Math.trunc(next) || 0) }));
  }

  function handleIncrement(pack: MultiPricePack) {
    const current = quantities[pack.id] ?? 0;
    // Stepping up from empty starts at the MOQ (in pieces) — never at a case.
    setQuantity(pack, current === 0 ? Math.max(1, pack.moq) : current + 1);
  }

  function handleDecrement(pack: MultiPricePack) {
    const current = quantities[pack.id] ?? 0;
    if (current <= 0) return;
    // Decrementing from the MOQ clears the line instead of going below it.
    setQuantity(pack, current <= pack.moq ? 0 : current - 1);
  }

  function handleQuantityInput(pack: MultiPricePack, value: string) {
    const parsed = Number.parseInt(value, 10);
    setQuantity(pack, Number.isNaN(parsed) || parsed <= 0 ? 0 : parsed);
  }

  /** Local mirror of the server rule, so the message appears while typing. */
  function localGuard(pack: MultiPricePack, pricing: RetailerPiecePricing): string | null {
    if (!pricing.orderable) return pricing.message ?? 'That quantity is not available for this pack.';
    return null;
  }

  function handleAddSinglePack(pack: MultiPricePack, presetQty?: number) {
    const qty = presetQty ?? (quantities[pack.id] ?? 0);
    const pricing = pricingFor(pack, qty);
    const guard = localGuard(pack, pricing);
    if (guard) {
      setPackErrors((prev) => ({ ...prev, [pack.id]: guard }));
      return;
    }
    // A direct add (e.g. "Add to cart" on the empty state) must keep the
    // stepper in sync with what the server now holds.
    if (presetQty !== undefined) {
      setQuantities((prev) => ({ ...prev, [pack.id]: qty }));
    }

    setPendingPackId(pack.id);
    setPackErrors((prev) => ({ ...prev, [pack.id]: null }));
    setPackSuccess((prev) => ({ ...prev, [pack.id]: null }));

    startTransition(async () => {
      try {
        const result = await addToCartAction(pack.id, qty);
        if ('error' in result) {
          setPackErrors((prev) => ({ ...prev, [pack.id]: result.error ?? 'Could not add to cart.' }));
        } else {
          setPackSuccess((prev) => ({
            ...prev,
            [pack.id]: `Added ${qty} pcs of ${pack.pack_name} to cart`,
          }));
          setInCartMap((prev) => ({
            ...prev,
            [pack.id]: { quantity: qty, cartItemId: prev[pack.id]?.cartItemId ?? null },
          }));
          router.refresh();
        }
      } catch {
        setPackErrors((prev) => ({ ...prev, [pack.id]: 'Failed to add to cart. Please try again.' }));
      } finally {
        setPendingPackId(null);
      }
    });
  }

  function handleUpdateSinglePack(pack: MultiPricePack) {
    const inCart = inCartMap[pack.id];
    const qty = quantities[pack.id] ?? 0;

    if (qty === 0 && inCart?.cartItemId) {
      setPendingPackId(pack.id);
      startTransition(async () => {
        try {
          const result = await removeCartItemAction(inCart.cartItemId!);
          if ('error' in result) {
            setPackErrors((prev) => ({ ...prev, [pack.id]: result.error ?? 'Could not remove item.' }));
          } else {
            setInCartMap((prev) => ({ ...prev, [pack.id]: { quantity: 0, cartItemId: null } }));
            setPackSuccess((prev) => ({ ...prev, [pack.id]: `Removed ${pack.pack_name} from cart` }));
            router.refresh();
          }
        } catch {
          setPackErrors((prev) => ({ ...prev, [pack.id]: 'Failed to update cart.' }));
        } finally {
          setPendingPackId(null);
        }
      });
      return;
    }

    const guard = localGuard(pack, pricingFor(pack, qty));
    if (guard) {
      setPackErrors((prev) => ({ ...prev, [pack.id]: guard }));
      return;
    }

    setPendingPackId(pack.id);
    setPackErrors((prev) => ({ ...prev, [pack.id]: null }));

    startTransition(async () => {
      try {
        if (inCart?.cartItemId) {
          const result = await updateCartQuantityAction(inCart.cartItemId, qty);
          if ('error' in result) {
            setPackErrors((prev) => ({ ...prev, [pack.id]: result.error ?? 'Could not update quantity.' }));
          } else {
            setInCartMap((prev) => ({ ...prev, [pack.id]: { quantity: qty, cartItemId: inCart.cartItemId } }));
            setPackSuccess((prev) => ({ ...prev, [pack.id]: `Updated to ${qty} pcs` }));
            router.refresh();
          }
        } else {
          const result = await addToCartAction(pack.id, qty);
          if ('error' in result) {
            setPackErrors((prev) => ({ ...prev, [pack.id]: result.error ?? 'Could not add to cart.' }));
          } else {
            setInCartMap((prev) => ({ ...prev, [pack.id]: { quantity: qty, cartItemId: null } }));
            setPackSuccess((prev) => ({ ...prev, [pack.id]: `Added ${qty} pcs to cart` }));
            router.refresh();
          }
        }
      } catch {
        setPackErrors((prev) => ({ ...prev, [pack.id]: 'Could not update cart.' }));
      } finally {
        setPendingPackId(null);
      }
    });
  }

  const modifiedPacks = packs.filter((pack) => {
    const selectedQty = quantities[pack.id] ?? 0;
    const inCartQty = inCartMap[pack.id]?.quantity ?? 0;
    return selectedQty > 0 && selectedQty !== inCartQty;
  });

  const totalSelectedPcs = modifiedPacks.reduce((sum, pack) => sum + (quantities[pack.id] ?? 0), 0);
  const totalSelectedLanded = modifiedPacks.reduce(
    (sum, pack) => sum + pricingFor(pack, quantities[pack.id] ?? 0).lineTotal,
    0
  );

  function handleAddAllSelected() {
    if (modifiedPacks.length === 0) return;

    for (const pack of modifiedPacks) {
      const qty = quantities[pack.id] ?? 0;
      const guard = localGuard(pack, pricingFor(pack, qty));
      if (guard) {
        setPackErrors((prev) => ({ ...prev, [pack.id]: guard }));
        return;
      }
    }

    setPendingPackId('all');
    setGeneralError(null);

    startTransition(async () => {
      try {
        const results = await Promise.all(
          modifiedPacks.map(async (pack) => {
            const qty = quantities[pack.id] ?? 0;
            const inCart = inCartMap[pack.id];
            if (inCart?.cartItemId) {
              return updateCartQuantityAction(inCart.cartItemId, qty);
            }
            return addToCartAction(pack.id, qty);
          })
        );

        const firstError = results.find((res) => 'error' in res && res.error);
        if (firstError && 'error' in firstError) {
          setGeneralError(firstError.error ?? 'Some items could not be updated.');
        } else {
          setInCartMap((prev) => {
            const next = { ...prev };
            for (const pack of modifiedPacks) {
              next[pack.id] = {
                quantity: quantities[pack.id] ?? 0,
                cartItemId: prev[pack.id]?.cartItemId ?? null,
              };
            }
            return next;
          });
          router.refresh();
        }
      } catch {
        setGeneralError('Failed to add selected packs to cart. Please try again.');
      } finally {
        setPendingPackId(null);
      }
    });
  }

  /**
   * 1-click checkout for ONE pack: the server action still re-validates the
   * exact (packId, pieces) pair and redirects to checkout on success.
   */
  function handleBuyPack(pack: MultiPricePack) {
    const qty = Math.max(pack.moq, quantities[pack.id] ?? pack.moq);

    setPendingPackId('buynow');
    startTransition(async () => {
      try {
        const result = await buyNowAction(pack.id, qty);
        if (result && 'error' in result) {
          setGeneralError(result.error ?? 'Could not initiate checkout.');
        }
      } catch {
        setGeneralError('Could not start checkout.');
      } finally {
        setPendingPackId(null);
      }
    });
  }

  if (packs.length === 0) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-800">
        No pack sizes are currently available for this product.
      </section>
    );
  }

  // Sticky summary context: the pending quantity of the SELECTED variant
  // (when it differs from what is confirmed in the cart) plus the real
  // server-computed cart summary. Nothing here is a second total — the
  // money strings are either the server summary or the same piece engine
  // output the rest of the page shows.
  const selectedPackData = packs.find((pack) => pack.id === effectiveSelectedId) ?? null;
  const pendingAdd = (() => {
    if (!selectedPackData) return null;
    const qty = quantities[selectedPackData.id] ?? 0;
    const inCartQty = inCartMap[selectedPackData.id]?.quantity ?? 0;
    if (qty <= 0 || qty === inCartQty) return null;
    const pricing = pricingFor(selectedPackData, qty);
    if (!pricing.orderable) return null;
    return {
      pack: selectedPackData,
      qty,
      lineTotal: pricing.lineTotal,
      // True when the line already exists in the cart — the bar must then
      // UPDATE the line to the exact quantity, never merge into it.
      isUpdate: inCartQty > 0,
    };
  })();
  const hasCartItems = (cartSummary?.itemCount ?? 0) > 0;
  const showStickyBar = hasCartItems || pendingAdd !== null;

  return (
    <section
      aria-label="Piece price and quantity"
      className="overflow-hidden rounded-2xl border border-mint-200 bg-white shadow-card"
    >
      {/* Section Header */}
      <div className="flex items-center justify-between border-b border-slate-100 bg-mint-50 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-slate-900">
            Quantity
          </h2>
          <p className="mt-0.5 text-[10px] text-slate-500">
            Price updates live with quantity · Tax treatment is not verified
          </p>
        </div>
        <PackageCheck className="h-5 w-5 text-primary-600" aria-hidden="true" />
      </div>

      {/* Selected purchase card + slim rows for the other sizes */}
      <div className="space-y-3 p-3 sm:p-5">
        {packs.map((pack) => {
          const qty = quantities[pack.id] ?? 0;
          const inCart = inCartMap[pack.id];
          const isItemInCart = (inCart?.quantity ?? 0) > 0;
          const isModified = qty !== (inCart?.quantity ?? 0);
          const isCurrentPending = pendingPackId === pack.id || pendingPackId === 'all';
          const packError = packErrors[pack.id];
          const packSuccessMsg = packSuccess[pack.id];
          const isSelectedVariant = pack.id === effectiveSelectedId;
          const pricing = pricingFor(pack, qty);
          const quote = quoteFor(pack, qty);
          const suggestions = suggestedQuantities({
            unitsPerCase: pack.units_per_case,
            moq: pack.moq,
            tiers: pack.tiers,
            allowLoosePieces: pack.allowLoosePieces !== false,
          });

          // Slim row for every non-selected size: name, from-rate, stepper,
          // one compact action. No slabs, MRP or breakdown — the purchase
          // card above and the price block own those, each shown once.
          if (!isSelectedVariant) {
            return (
              <article
                key={pack.id}
                aria-label={`${pack.pack_name} pack options`}
                className="rounded-2xl border border-slate-200 bg-white"
              >
                <div className="flex flex-wrap items-center gap-2 p-2.5 sm:p-3">
                  <div className="min-w-0 flex-1 basis-28">
                    <h3 className="truncate text-xs font-bold text-slate-900">{pack.pack_name}</h3>
                    <p className="mt-0.5 truncate text-[10px] font-medium text-slate-500">
                      from {formatInr(pack.unitPrice)}/pc · min {pack.moq} pc{pack.moq === 1 ? '' : 's'}
                    </p>
                    {isItemInCart ? (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-mint-50 px-2 py-0.5 text-[10px] font-bold text-mint-700">
                        In cart: {inCart?.quantity} pcs
                      </span>
                    ) : null}
                  </div>

                  <div
                    className="flex h-11 items-center overflow-hidden rounded-xl border border-slate-400 bg-white"
                    role="group"
                    aria-label={`${productName} - ${pack.pack_name} quantity in pieces`}
                  >
                    <button
                      type="button"
                      onClick={() => handleDecrement(pack)}
                      disabled={qty <= 0 || isCurrentPending}
                      className="flex h-full w-11 items-center justify-center text-slate-700 transition hover:bg-slate-100 active:bg-slate-200 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                      aria-label={`Decrease quantity of ${productName} - ${pack.pack_name} by 1 piece`}
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      value={qty}
                      disabled={isCurrentPending}
                      onChange={(event) => handleQuantityInput(pack, event.target.value)}
                      className="no-spinner h-full w-12 border-x border-slate-400 bg-white text-center text-sm font-bold text-slate-900 outline-none focus:bg-primary-50/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                      aria-label={`Quantity in pieces of ${productName} - ${pack.pack_name}`}
                    />
                    <button
                      type="button"
                      onClick={() => handleIncrement(pack)}
                      disabled={isCurrentPending}
                      className="flex h-full w-11 items-center justify-center text-slate-700 transition hover:bg-slate-100 active:bg-slate-200 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                      aria-label={`Increase quantity of ${productName} - ${pack.pack_name} by 1 piece`}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  {qty === 0 && isItemInCart ? (
                    <button
                      type="button"
                      onClick={() => handleUpdateSinglePack(pack)}
                      disabled={isCurrentPending}
                      className="flex h-11 items-center gap-1.5 rounded-xl border border-slate-400 bg-white px-3 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                    >
                      {isCurrentPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      Remove
                    </button>
                  ) : qty === 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        openSheet({
                          pack,
                          qty: Math.max(1, pack.moq),
                          mode: 'add',
                          cartItemId: null,
                          inCartQuantity: 0,
                        })
                      }
                      disabled={isCurrentPending}
                      aria-label={quantityTriggerLabel(`${productName} - ${pack.pack_name}`)}
                      className="flex h-11 items-center gap-1 rounded-xl border border-action-500 bg-white px-3.5 text-[11px] font-bold text-action-700 transition hover:border-action-400 hover:bg-action-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add pieces
                    </button>
                  ) : isItemInCart && !isModified ? (
                    <div className="flex h-11 items-center gap-1.5 rounded-xl bg-mint-50 px-3.5 text-[11px] font-bold text-mint-700">
                      <Check className="h-4 w-4 text-mint-600" />
                      <span>In cart · {formatInr(pricing.lineTotal)}</span>
                    </div>
                  ) : isItemInCart ? (
                    <button
                      type="button"
                      onClick={() => handleUpdateSinglePack(pack)}
                      disabled={isCurrentPending}
                      className="flex h-11 items-center gap-1.5 rounded-xl bg-action-600 px-4 text-[11px] font-bold text-white shadow-sm transition hover:bg-action-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                    >
                      {isCurrentPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      Update · {formatInr(pricing.lineTotal)}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleAddSinglePack(pack)}
                      disabled={isCurrentPending || !pricing.orderable}
                      className="flex h-11 items-center gap-1.5 rounded-xl bg-action-600 px-4 text-[11px] font-bold text-white shadow-sm transition hover:bg-action-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                    >
                      {isCurrentPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShoppingCart className="h-3.5 w-3.5" />
                      )}
                      Add to cart · {formatInr(pricing.lineTotal)}
                    </button>
                  )}
                </div>

                {packError ? (
                  <p role="alert" className="flex items-center gap-1 px-3 pb-2.5 text-[11px] font-semibold text-primary-700">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    {packError}
                  </p>
                ) : null}
                {packSuccessMsg ? (
                  <p role="status" className="flex items-center gap-1 px-3 pb-2.5 text-[11px] font-semibold text-mint-700">
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    {packSuccessMsg}
                  </p>
                ) : null}
              </article>
            );
          }

          return (
            <article
              key={pack.id}
              aria-label={`${pack.pack_name} pack options`}
              className="relative overflow-hidden rounded-2xl border border-primary-600/70 bg-white ring-2 ring-primary-100"
            >
              <div className="p-3 sm:p-4">
                {/* Pack name + in-cart status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-slate-900 sm:text-base">{pack.pack_name}</h3>
                    {qty === 0 ? (
                      <p className="mt-0.5 truncate text-[10px] font-medium text-slate-500">
                        from {formatInr(pack.unitPrice)}/pc · min order {pack.moq} pc{pack.moq === 1 ? '' : 's'}
                      </p>
                    ) : null}
                  </div>
                  {isItemInCart ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-mint-50 px-2 py-0.5 text-[10px] font-bold text-mint-700">
                      In cart: {inCart?.quantity} pcs
                    </span>
                  ) : null}
                </div>

                {/* Quantity stepper in pieces */}
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-slate-600">
                    Quantity (pcs)
                  </span>
                  <div
                    className="flex h-11 items-center overflow-hidden rounded-xl border border-slate-400 bg-white shadow-sm"
                    role="group"
                    aria-label={`${productName} - ${pack.pack_name} quantity in pieces`}
                  >
                    <button
                      type="button"
                      onClick={() => handleDecrement(pack)}
                      disabled={qty <= 0 || isCurrentPending}
                      className="flex h-full w-11 items-center justify-center text-slate-700 transition hover:bg-slate-100 active:bg-slate-200 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                      aria-label={`Decrease quantity of ${productName} - ${pack.pack_name} by 1 piece`}
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      value={qty}
                      disabled={isCurrentPending}
                      onChange={(event) => handleQuantityInput(pack, event.target.value)}
                      className="no-spinner h-full w-14 border-x border-slate-400 bg-white text-center text-sm font-bold text-slate-900 outline-none focus:bg-primary-50/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                      aria-label={`Quantity in pieces of ${productName} - ${pack.pack_name}`}
                    />
                    <button
                      type="button"
                      onClick={() => handleIncrement(pack)}
                      disabled={isCurrentPending}
                      className="flex h-full w-11 items-center justify-center text-slate-700 transition hover:bg-slate-100 active:bg-slate-200 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                      aria-label={`Increase quantity of ${productName} - ${pack.pack_name} by 1 piece`}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Marketplace action row — outlined Add/Update (secondary) +
                    filled blue buy-now (primary). This is the page's single
                    buy-now CTA. */}
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  {qty === 0 && isItemInCart ? (
                    <button
                      type="button"
                      onClick={() => handleUpdateSinglePack(pack)}
                      disabled={isCurrentPending}
                      className="flex min-h-[2.75rem] items-center justify-center px-2 py-2 text-center leading-tight gap-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                    >
                      {isCurrentPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                      Remove from cart
                    </button>
                  ) : qty === 0 ? (
                    // Quantity-first: the tap opens the chooser at the MOQ
                    // instead of silently adding one minimum order. Nothing
                    // reaches the cart until the customer has seen the total.
                    <button
                      type="button"
                      onClick={() =>
                        openSheet({
                          pack,
                          qty: Math.max(1, pack.moq),
                          mode: 'add',
                          cartItemId: null,
                          inCartQuantity: 0,
                        })
                      }
                      disabled={isCurrentPending}
                      aria-label={quantityTriggerLabel(`${productName} - ${pack.pack_name}`)}
                      className="flex min-h-[2.75rem] items-center justify-center px-2 py-2 text-center leading-tight gap-1.5 rounded-xl bg-action-600 text-xs font-bold text-white shadow-sm transition hover:bg-action-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                    >
                      {isCurrentPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShoppingCart className="h-4 w-4" />
                      )}
                      Add to cart
                    </button>
                  ) : isItemInCart && !isModified ? (
                    <div className="flex min-h-[2.75rem] items-center justify-center px-2 py-2 text-center leading-tight gap-1.5 rounded-xl bg-mint-50 text-xs font-bold text-mint-700">
                      <Check className="h-4 w-4 text-mint-600" />
                      In cart · {formatInr(pricing.lineTotal)}
                    </div>
                  ) : isItemInCart ? (
                    <button
                      type="button"
                      onClick={() => handleUpdateSinglePack(pack)}
                      disabled={isCurrentPending}
                      className="flex min-h-[2.75rem] items-center justify-center px-2 py-2 text-center leading-tight gap-1.5 rounded-xl border border-action-500 bg-white text-xs font-bold text-action-700 transition hover:bg-action-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                    >
                      {isCurrentPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
                      Update · {formatInr(pricing.lineTotal)}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleAddSinglePack(pack)}
                      disabled={isCurrentPending || !pricing.orderable}
                      className="flex min-h-[2.75rem] items-center justify-center px-2 py-2 text-center leading-tight gap-1.5 rounded-xl border border-action-500 bg-white text-xs font-bold text-action-700 transition hover:bg-action-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                    >
                      {isCurrentPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShoppingCart className="h-4 w-4" />
                      )}
                      Add to cart · {formatInr(pricing.lineTotal)}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleBuyPack(pack)}
                    disabled={isPending}
                    className="flex min-h-[2.75rem] items-center justify-center px-2 py-2 text-center leading-tight gap-1.5 rounded-xl bg-action-600 text-xs font-bold text-white shadow-sm transition hover:bg-action-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                  >
                    {isPending && pendingPackId === 'buynow' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Zap className="h-4 w-4" />
                    )}
                    Buy now
                  </button>
                </div>

                {/* Quantity-first ladder, built from this pack's REAL slabs.

                    The pills are the sheet's own ranges, so tapping one opens the
                    chooser already on that step; the table underneath is what the
                    customer came to see (what a bigger order actually saves) and it
                    is generated by buildQuantityOfferRows, i.e. by the same engine
                    that prices the cart — never a hardcoded percentage. */}
                <QuantityLadder
                  quote={quote}
                  suggestions={suggestions}
                  disabled={isCurrentPending}
                  onPick={(value) => setQuantity(pack, value)}
                  onInspect={(value) =>
                    openSheet({
                      pack,
                      qty: value,
                      cartItemId: inCartMap[pack.id]?.cartItemId ?? null,
                      inCartQuantity: inCartMap[pack.id]?.quantity ?? 0,
                      mode: (inCartMap[pack.id]?.quantity ?? 0) > 0 ? 'update' : 'add',
                    })
                  }
                />

                {/* The line total for the CURRENT quantity, from the canonical
                    engine. The ladder above answers "what if I ordered more". */}
                {qty > 0 ? (
                  <RetailerLineBreakdown className="mt-2.5" pricing={pricing} />
                ) : null}

                {/* Live MOQ validation — mirrors the rule the server enforces
                    before anything is written to the cart. Without this the
                    Add button would simply be disabled with no reason given. */}
                {qty > 0 && qty < pack.moq ? (
                  <p
                    role="alert"
                    className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold leading-4 text-amber-800"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Minimum order quantity is {pack.moq} pc{pack.moq === 1 ? '' : 's'} — increase the
                      quantity to add this size to the cart.
                    </span>
                  </p>
                ) : null}

                {packError ? (
                  <p role="alert" className="mt-2.5 flex items-center gap-1 text-[11px] font-semibold text-primary-700">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    {packError}
                  </p>
                ) : null}
                {packSuccessMsg ? (
                  <p role="status" className="mt-2.5 flex items-center gap-1 text-[11px] font-semibold text-mint-700">
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    {packSuccessMsg}
                  </p>
                ) : null}
              </div>
            </article>
          );
        })}

        {/* Batch order bar for several sizes at once */}
        {modifiedPacks.length > 1 ? (
          <div className="rounded-2xl border border-primary-200 bg-primary-50/70 p-3.5 shadow-sm sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-primary-700">
                  Multiple sizes selected
                </p>
                <p className="mt-0.5 text-xs font-bold text-slate-900 sm:text-sm">
                  {modifiedPacks.map((p) => `${p.pack_name} × ${quantities[p.id]} pcs`).join(', ')}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Total: {totalSelectedPcs} pcs · {formatInr(totalSelectedLanded)}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleAddAllSelected}
                  disabled={isPending}
                  className="flex h-11 items-center gap-2 rounded-xl bg-action-600 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-action-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                >
                  {isPending && pendingPackId === 'all' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShoppingCart className="h-4 w-4" />
                  )}
                  Add all selected ({totalSelectedPcs} pcs)
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {generalError ? (
          <div
            role="alert"
            className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-xs font-medium text-primary-700"
          >
            {generalError}
          </div>
        ) : null}

        <div className="flex items-center justify-center gap-1.5 pt-1 text-[10px] text-slate-600">
          <ShieldCheck className="h-3.5 w-3.5 text-mint-600" aria-hidden="true" />
          <span>
            Piece prices and MOQs are recalculated on Maharani Traders servers before the order is placed.
          </span>
        </div>
      </div>

      {/* One quantity chooser for the page. In `update` mode it SETS the
          existing line to the chosen quantity (never merges into it); in `add`
          mode it writes a new line. Either way the action receives only
          (packId | cartItemId, pieces) and the server re-prices and re-validates. */}
      {sheet ? (
        <QuantitySheet
          open
          onClose={() => setSheet(null)}
          productName={productName}
          gstPercent={gstPercent}
          mode={sheet.mode}
          pack={{
            id: sheet.pack.id,
            pack_name: sheet.pack.pack_name,
            units_per_case: sheet.pack.units_per_case,
            mrp: sheet.pack.mrp,
            moq: sheet.pack.moq,
            derivedPiecePrice: sheet.pack.derivedPiecePrice,
            tiers: sheet.pack.tiers,
            // The catalogue payload publishes a status, not a count: an unknown
            // stock figure must not become an invented client-side ceiling.
            stockAvailable: null,
            inCartQuantity: sheet.inCartQuantity,
            cartItemId: sheet.cartItemId,
          }}
          onAdded={(pieces) => {
            setQuantities((prev) => ({ ...prev, [sheet.pack.id]: pieces }));
            setInCartMap((prev) => ({
              ...prev,
              [sheet.pack.id]: { quantity: pieces, cartItemId: prev[sheet.pack.id]?.cartItemId ?? null },
            }));
            setPackErrors((prev) => ({ ...prev, [sheet.pack.id]: null }));
            setPackSuccess((prev) => ({
              ...prev,
              [sheet.pack.id]: `${pieces} pcs of ${sheet.pack.pack_name} saved to cart`,
            }));
            setSheet(null);
            router.refresh();
          }}
        />
      ) : null}

      {/* Mobile sticky cart summary — the single fixed bar on this page.
          Sits above the bottom navigation and respects the same safe-area
          inset, so the two never overlap. Shows the real server-computed
          cart totals; when the selected variant has a pending quantity it
          also offers the add action for exactly that variant. */}
      {showStickyBar ? (
        <aside
          role="region"
          aria-label="Current cart summary"
          className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 border-t border-slate-200 bg-white/95 px-3 py-2.5 shadow-[0_-8px_30px_rgba(15,23,42,0.12)] backdrop-blur-xl lg:hidden"
        >
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-[9px] font-bold uppercase tracking-wider text-slate-600">
                {hasCartItems
                  ? `Cart · ${cartSummary?.itemCount} piece${cartSummary?.itemCount === 1 ? '' : 's'}`
                  : 'Cart is empty'}
              </p>
              <p className="truncate text-base font-extrabold tracking-tight text-slate-950">
                {hasCartItems ? formatInr(cartSummary!.grandTotal) : pendingAdd ? formatInr(pendingAdd.lineTotal) : formatInr(0)}
              </p>
              {hasCartItems && (cartSummary?.savings ?? 0) > 0 ? (
                <p className="truncate text-[10px] font-bold text-mint-700">
                  Saving {formatInr(cartSummary!.savings)} vs MRP
                </p>
              ) : pendingAdd ? (
                <p className="truncate text-[10px] font-bold text-primary-700">
                  + {pendingAdd.pack.pack_name} × {pendingAdd.qty} pcs
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {pendingAdd ? (
                <button
                  type="button"
                  // Update (not merge) when the line already exists in the
                  // cart, so a reduced quantity is set exactly — the server
                  // re-validates either way.
                  onClick={() => handleUpdateSinglePack(pendingAdd.pack)}
                  disabled={isPending}
                  aria-label={
                    pendingAdd.isUpdate
                      ? `Update ${pendingAdd.pack.pack_name} in cart to ${pendingAdd.qty} pieces`
                      : `Add ${pendingAdd.pack.pack_name} to cart, ${pendingAdd.qty} pieces`
                  }
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1 rounded-xl border px-3 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600',
                    hasCartItems
                      ? 'border-action-500 bg-white text-action-700 hover:bg-action-50'
                      : 'border-action-600 bg-action-600 text-white hover:bg-action-700'
                  )}
                >
                  {pendingPackId === pendingAdd.pack.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : pendingAdd.isUpdate ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <ShoppingCart className="h-3.5 w-3.5" />
                  )}
                  {pendingAdd.isUpdate ? 'Update' : 'Add'}
                </button>
              ) : null}
              {hasCartItems ? (
                <Link
                  href="/retailer/cart"
                  className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-action-600 px-4 text-[11px] font-bold text-white shadow-sm transition hover:bg-action-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-600"
                >
                  View Cart <ChevronRight className="h-4 w-4" />
                </Link>
              ) : null}
            </div>
          </div>
        </aside>
      ) : null}
    </section>
  );
}

/**
 * The quantity ladder on the purchase card.
 *
 * Three things, in the order a shopkeeper needs them:
 *   1. QUICK STEPS — the pack's own slab boundaries (via `suggestedQuantities`,
 *      which reads the real tiers), so nobody has to do arithmetic to reach a
 *      better rate;
 *   2. the LADDER — range, rate, discount and per-piece saving, generated by
 *      `buildQuantityOfferSummary`. A pack with one price gets one honest row;
 *   3. one CHOOSE QUANTITY trigger, which opens the sheet seeded with whatever
 *      step was tapped.
 *
 * The current row is marked with colour AND a word ("CURRENT"), because colour
 * alone is not a label. Nothing here computes a price: every figure comes from
 * `QuantityOfferSummary`.
 */
function QuantityLadder({
  quote,
  suggestions,
  disabled,
  onPick,
  onInspect,
}: {
  quote: ReturnType<typeof buildQuantityOfferSummary>;
  suggestions: number[];
  disabled: boolean;
  onPick: (value: number) => void;
  onInspect: (value: number) => void;
}) {
  const current = quote.progress.current;
  const seed = current?.minQuantity ?? suggestions[0] ?? 1;

  return (
    <div className="mt-2.5">
      {suggestions.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[9px] font-semibold uppercase tracking-wide text-slate-600">Quick pick</span>
          {suggestions.map((value) => (
            <button
              key={value}
              type="button"
              disabled={disabled}
              onClick={() => onPick(value)}
              aria-pressed={current ? value >= current.minQuantity && (current.maxQuantity === null || value <= current.maxQuantity) : false}
              aria-label={`Set quantity to ${value} pieces`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-400 bg-white px-2 text-[10px] font-bold text-slate-600 transition hover:border-primary-500 hover:text-primary-700 disabled:opacity-50 aria-pressed:border-slate-900 aria-pressed:bg-slate-900 aria-pressed:text-white"
            >
              {value}
            </button>
          ))}
        </div>
      ) : null}

      {quote.hasTiers ? (
        <div className="mt-2 overflow-hidden rounded-xl border border-slate-200">
          <table className="w-full text-left text-[11px]">
            <caption className="sr-only">Quantity-wise price for this pack</caption>
            <thead className="bg-slate-50 text-[9px] uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-2.5 py-1.5 font-semibold">Qty (pcs)</th>
                <th scope="col" className="px-2 py-1.5 font-semibold">Rate</th>
                <th scope="col" className="px-2 py-1.5 font-semibold">Discount</th>
                <th scope="col" className="px-2.5 py-1.5 text-right font-semibold">Save/pc</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {quote.rows.map((row) => (
                <tr
                  key={row.tierId ?? `${row.minQuantity}-${row.maxQuantity ?? 'top'}`}
                  className={row.isCurrent ? 'bg-primary-50' : 'bg-white'}
                  aria-current={row.isCurrent ? 'true' : undefined}
                >
                  <td className="px-2.5 py-1.5 font-bold text-slate-800">
                    {quantityRangeLabel(row.minQuantity, row.maxQuantity)}
                    {row.isCurrent ? <span className="ml-1 text-[9px] font-bold text-primary-700">CURRENT</span> : null}
                  </td>
                  <td className="px-2 py-1.5 font-semibold text-slate-800">{formatInr(row.unitPrice)}</td>
                  <td className="px-2 py-1.5">
                    {row.discountPercent !== null ? (
                      <span className="rounded bg-mint-100 px-1 py-0.5 font-bold text-mint-700">{row.discountPercent}% off</span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-semibold text-mint-700">
                    {row.savingsPerPiece > 0 ? formatInr(row.savingsPerPiece) : <span className="text-slate-500">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-2 text-[10px] text-slate-600">
          One price at every quantity for this pack.
        </p>
      )}

      {/* The unlock line names the NEXT real slab and its real discount; at the
          top of the ladder it congratulates instead of inventing a step. */}
      {quote.progress.hint ? (
        <p className="mt-1.5 text-[11px] font-semibold text-primary-700">{quote.progress.hint}</p>
      ) : quote.progress.bestHint ? (
        <p className="mt-1.5 text-[11px] font-semibold text-mint-700">{quote.progress.bestHint}</p>
      ) : null}

      <button
        type="button"
        onClick={() => onInspect(seed)}
        disabled={disabled}
        className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50 px-3 text-[11px] font-bold text-primary-800 transition hover:border-primary-300 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
      >
        <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
        Choose quantity
      </button>
    </div>
  );
}
