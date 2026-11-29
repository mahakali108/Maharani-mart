'use client';

import { useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import { AlertCircle, Check, ChevronRight, Loader2, Minus, Plus, ShoppingCart, Tag, TrendingDown, X } from 'lucide-react';
import { addToCartAction, updateCartQuantityAction } from '@/lib/retailer/cart-actions';
import { calcDiscountPercent, formatInr } from '@/lib/retailer/format';
import type { PricingTier } from '@/lib/retailer/case-pricing';
import { StoredImage } from '@/components/media/stored-image';
import {
  buildQuantityOfferSummary,
  maxSelectableQuantity,
  quantityRangeLabel,
  validateQuantity,
} from '@/lib/retailer/quantity-offers';
import { cn } from '@/lib/utils/cn';

export interface QuantitySheetPack {
  id: string;
  pack_name: string;
  /** Pieces per case, used by the tier engine to resolve sellable slabs. */
  units_per_case: number;
  /** Printed MRP per piece. */
  mrp: number | null;
  /** Minimum order quantity in PIECES. */
  moq: number;
  /** Server-resolved GST-inclusive fallback rate per piece. */
  derivedPiecePrice: number;
  /** This pack's configured selling tiers. */
  tiers: PricingTier[];
  /** `null` when the server did not publish a numeric stock count. */
  stockAvailable?: number | null;
  /** Pieces already in the cart for this pack. */
  inCartQuantity?: number;
  cartItemId?: string | null;
  imageUrl?: string | null;
}

/**
 * QUANTITY-FIRST ADDITION.
 *
 * The customer chooses HOW MANY before anything goes in the cart. The sheet is
 * the single place that decision is made, so nothing is added at a default
 * quantity and then corrected in the cart.
 *
 * What it shows, and where each figure comes from:
 *   - MRP, selling price, stock, MOQ — the same server values the product card
 *     was rendered with;
 *   - the tier table — `buildQuantityOfferSummary`, which reads the REAL
 *     `product_pricing_tiers` rows through the canonical engine. A pack with one
 *     slab shows one honest row and no "unlock" hint;
 *   - savings — computed against the first (departure) slab and printed MRP,
 *     never against an invented "list price";
 *   - final total — `calculateRetailerPiecePrice(...).lineTotal`, i.e. exactly
 *     what the server quotes for that quantity (GST inclusive).
 *
 * Purchasing is still server-authoritative: the action receives only
 * `(packId, pieces)` and re-prices, re-checks MOQ and stock. A stale sheet cannot
 * order something the server refuses, and checkout re-quotes again.
 */
export function QuantitySheet({
  open,
  onClose,
  productName,
  brandName,
  gstPercent,
  pack,
  mode = 'add',
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  productName: string;
  brandName?: string;
  gstPercent: number;
  pack: QuantitySheetPack;
  /** `add` inserts a line; `update` sets an existing line's exact quantity. */
  mode?: 'add' | 'update';
  onAdded?: (quantity: number) => void;
}) {
  const panelId = useId();
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [pending, startTransition] = useTransition();

  /**
   * Every piece of sheet state belongs to ONE opening.
   *
   * Keying on the opening identity (open + pack + the quantity already in the
   * cart) means a fresh sheet is a fresh mount: it starts at the right quantity,
   * has no stale error, no stale "saved" banner and has not been "touched". The
   * alternative — an effect that assigns five pieces of state on open — renders
   * the previous opening's contents for a frame and is exactly the kind of
   * cascading render React asks components not to do.
   */
  const opening = `${open ? 'open' : 'closed'}:${pack.id}:${pack.inCartQuantity ?? 0}:${pack.moq}`;
  return (
    <QuantitySheetBody
      key={opening}
      open={open}
      onClose={onClose}
      productName={productName}
      brandName={brandName}
      gstPercent={gstPercent}
      pack={pack}
      mode={mode}
      onAdded={onAdded}
      panelId={panelId}
      titleId={titleId}
      closeRef={closeRef}
      pending={pending}
      startTransition={startTransition}
    />
  );
}

function QuantitySheetBody({
  open,
  onClose,
  productName,
  brandName,
  gstPercent,
  pack,
  mode,
  onAdded,
  panelId,
  titleId,
  closeRef,
  pending,
  startTransition,
}: {
  open: boolean;
  onClose: () => void;
  productName: string;
  brandName?: string;
  gstPercent: number;
  pack: QuantitySheetPack;
  mode: 'add' | 'update';
  onAdded?: (quantity: number) => void;
  panelId: string;
  titleId: string;
  closeRef: React.RefObject<HTMLButtonElement | null>;
  pending: boolean;
  startTransition: React.TransitionStartFunction;
}) {
  const [quantity, setQuantity] = useState(() =>
    pack.inCartQuantity && pack.inCartQuantity > 0 ? pack.inCartQuantity : Math.max(1, pack.moq)
  );
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  const max = maxSelectableQuantity({ moq: pack.moq, stockAvailable: pack.stockAvailable ?? null });

  // Focus the close button on open so Escape/Enter behave predictably for
  // keyboard and screen-reader users, and so the sheet is announceable. This
  // only talks to the DOM — no state is written here.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => closeRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open, closeRef]);

  // Escape closes; the page behind must not scroll while the sheet is open.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  const summary = useMemo(
    () =>
      buildQuantityOfferSummary({
        quantity,
        tiers: pack.tiers,
        unitsPerCase: pack.units_per_case,
        derivedPiecePrice: pack.derivedPiecePrice,
        gstPercent,
        moq: pack.moq,
        mrp: pack.mrp,
      }),
    [quantity, pack.tiers, pack.units_per_case, pack.derivedPiecePrice, gstPercent, pack.moq, pack.mrp]
  );

  const validation = useMemo(
    () => validateQuantity({ quantity, moq: pack.moq, stockAvailable: pack.stockAvailable ?? null }),
    [quantity, pack.moq, pack.stockAvailable]
  );

  if (!open) return null;

  const unitPrice = summary.pricing.unitPrice;
  const payable = summary.payable;
  const discountPercent = calcDiscountPercent(pack.mrp, unitPrice);
  const canSubmit = !pending && validation.ok && summary.pricing.orderable;
  const showValidation = touched || quantity > 0;

  function setQuantitySafe(next: number) {
    setError(null);
    setDone(null);
    setTouched(true);
    setQuantity(Math.max(0, Math.min(max, Math.trunc(next) || 0)));
  }

  function submit() {
    setTouched(true);
    if (!validation.ok) {
      setError(validation.message);
      return;
    }
    if (!summary.pricing.orderable) {
      setError(summary.pricing.message ?? 'This quantity is not available for this pack.');
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result =
          mode === 'update' && pack.cartItemId
            ? await updateCartQuantityAction(pack.cartItemId, quantity)
            : await addToCartAction(pack.id, quantity);
        if ('error' in result && result.error) {
          setError(result.error);
          return;
        }
        setDone(quantity);
        onAdded?.(quantity);
      } catch {
        setError('Could not reach the cart. Please try again.');
      }
    });
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" role="presentation">
      <button
        type="button"
        aria-label="Close quantity panel"
        className="absolute inset-0 bg-slate-900/50 backdrop-blur-[1px]"
        onClick={onClose}
        tabIndex={-1}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        id={panelId}
        className="relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-lg sm:rounded-3xl"
      >
        {/* ---------------------------------------------------------------- header */}
        <header className="flex items-start gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
          <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-slate-100 bg-ivory-50">
            <StoredImage src={pack.imageUrl ?? null} alt={productName} fill sizes="56px" className="object-contain p-1" />
          </span>
          <div className="min-w-0 flex-1">
            {brandName ? (
              <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-slate-500">{brandName}</p>
            ) : null}
            <h2 id={titleId} className="line-clamp-2 text-sm font-bold leading-5 text-slate-900">
              {productName}
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {pack.pack_name} · {summary.unitLabel}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            aria-label="Close quantity panel"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          {/* -------------------------------------------------------- price band */}
          <div className="rounded-2xl bg-ivory-50 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-xl font-bold tracking-tight text-primary-700">
                {formatInr(unitPrice)}
                <span className="text-[11px] font-medium text-slate-500"> /{summary.unitLabel.replace(/s$/, '')}</span>
              </p>
              <div className="flex items-center gap-2 text-[11px]">
                {pack.mrp != null && pack.mrp > 0 ? (
                  <span className="text-slate-500">
                    MRP{' '}
                    <span className={cn(pack.mrp > unitPrice && 'line-through')}>{formatInr(pack.mrp)}</span>
                  </span>
                ) : null}
                {discountPercent > 0 ? (
                  <span className="rounded-md bg-mint-100 px-1.5 py-0.5 font-bold text-mint-700">{discountPercent}% off</span>
                ) : null}
              </div>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <dt className="text-slate-500">Minimum (MOQ)</dt>
                <dd className="font-bold text-slate-800">{pack.moq} pcs</dd>
              </div>
              <div>
                <dt className="text-slate-500">Stock</dt>
                <dd className="font-bold text-slate-800">
                  {pack.stockAvailable == null ? 'As available' : `${pack.stockAvailable} pcs`}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">GST</dt>
                <dd className="font-bold text-slate-800">{gstPercent}% incl.</dd>
              </div>
            </dl>
            <p className="mt-1.5 text-[10px] text-slate-500">
              Sold in pieces{pack.units_per_case > 1 ? ` · ${pack.units_per_case} pcs per case` : ''}. Prices include GST.
            </p>
          </div>

          {/* ---------------------------------------------------------- quantity */}
          <section className="mt-3" aria-label="Choose quantity">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">How many?</h3>
              {quantity > max ? (
                <span className="text-[11px] font-semibold text-amber-800">Max {max} pcs</span>
              ) : null}
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <div
                className="flex h-12 flex-1 items-center overflow-hidden rounded-xl border border-slate-400 bg-white shadow-sm"
                role="group"
                aria-label={`Quantity of ${productName} in pieces`}
              >
                <button
                  type="button"
                  onClick={() => setQuantitySafe(Math.max(0, quantity - 1))}
                  disabled={pending || quantity <= 0}
                  className="flex h-full w-12 items-center justify-center text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                  aria-label="Decrease quantity by 1 piece"
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={max}
                  step={1}
                  value={quantity === 0 ? '' : quantity}
                  disabled={pending}
                  onChange={(event) => setQuantitySafe(Number(event.target.value))}
                  onBlur={() => setTouched(true)}
                  className="no-spinner h-full w-full min-w-0 border-x border-slate-400 bg-white text-center text-base font-bold text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                  aria-label="Quantity in pieces — type any number"
                  aria-describedby={`${panelId}-hint`}
                />
                <button
                  type="button"
                  onClick={() => setQuantitySafe(quantity === 0 ? Math.max(1, pack.moq) : quantity + 1)}
                  disabled={pending || quantity >= max}
                  className="flex h-full w-12 items-center justify-center text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                  aria-label="Increase quantity by 1 piece"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setQuantitySafe(Math.max(pack.moq, quantity))}
                disabled={pending}
                className="h-12 shrink-0 rounded-xl border border-slate-200 px-3 text-[11px] font-bold text-slate-700 transition hover:border-primary-200 hover:text-primary-700 disabled:opacity-50"
              >
                MOQ {pack.moq}
              </button>
            </div>

            {showValidation && !validation.ok ? (
              <p role="alert" className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-primary-700">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {validation.message}
              </p>
            ) : summary.progress.hint ? (
              <p id={`${panelId}-hint`} className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-primary-700">
                <TrendingDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {summary.progress.hint}
              </p>
            ) : summary.progress.bestHint ? (
              <p id={`${panelId}-hint`} className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-mint-700">
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {summary.progress.bestHint}
              </p>
            ) : (
              <p id={`${panelId}-hint`} className="mt-1.5 text-[11px] text-slate-500">
                This pack has a single price at every quantity.
              </p>
            )}
          </section>

          {/* -------------------------------------------------------- tier table */}
          {summary.hasTiers ? (
            <section className="mt-4" aria-label="Quantity-wise discount table">
              <h3 className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-600">
                <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Quantity-wise price
              </h3>
              <div className="mt-1.5 overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th scope="col" className="px-2.5 py-1.5 font-semibold">Qty</th>
                      <th scope="col" className="px-2 py-1.5 font-semibold">Rate / pc</th>
                      <th scope="col" className="px-2 py-1.5 font-semibold">Discount</th>
                      <th scope="col" className="px-2.5 py-1.5 text-right font-semibold">Save / pc</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.rows.map((row) => {
                      const active = row.isCurrent;
                      const range = quantityRangeLabel(row.minQuantity, row.maxQuantity);
                      return (
                        <tr
                          key={row.tierId ?? `${row.minQuantity}-${row.maxQuantity ?? 'top'}`}
                          className={cn(active ? 'bg-primary-50' : 'bg-white')}
                          aria-current={active ? 'true' : undefined}
                        >
                          <td className="px-2.5 py-1.5">
                            <span className={cn('font-bold', active ? 'text-primary-800' : 'text-slate-800')}>{range}</span>
                            <span className="ml-1 text-slate-500">{summary.unitLabel}</span>
                            {/* The current row is named, not merely tinted: a
                                shopkeeper with a colour-vision deficiency must
                                be able to tell which rate is being charged. */}
                            {active ? (
                              <span className="ml-1 rounded bg-primary-100 px-1 text-[9px] font-bold uppercase tracking-wide text-primary-800">
                                Current
                              </span>
                            ) : null}
                            {row.label ? <span className="block text-[10px] text-primary-700">{row.label}</span> : null}
                          </td>
                          <td className="px-2 py-1.5 font-semibold text-slate-800">{formatInr(row.unitPrice)}</td>
                          <td className="px-2 py-1.5">
                            {row.discountPercent !== null ? (
                              <span className="rounded bg-mint-100 px-1 py-0.5 font-bold text-mint-700">
                                {row.discountPercent}% off
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            {row.savingsPerPiece > 0 ? (
                              <span className="font-semibold text-mint-700">{formatInr(row.savingsPerPiece)}</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : (
            <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              No quantity discounts are configured for this pack — one price applies at every quantity.
            </p>
          )}

          {/* ---------------------------------------------------------- totals */}
          <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-3" aria-label="Order total">
            <dl className="space-y-1 text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-slate-600">
                  {quantity || 0} {summary.unitLabel} × {formatInr(unitPrice)}
                </dt>
                <dd className="font-semibold text-slate-800">{formatInr(payable)}</dd>
              </div>
              {summary.progress.next && summary.progress.piecesToNext ? (
                <div className="flex items-baseline justify-between gap-2 text-[11px]">
                  <dt className="text-slate-500">
                    At {quantityRangeLabel(summary.progress.next.minQuantity, summary.progress.next.maxQuantity)},{' '}
                    {summary.unitLabel} cost {formatInr(summary.progress.next.unitPrice)}
                  </dt>
                  <dd className="font-semibold text-primary-700">
                    {formatInr(Math.round(summary.progress.next.unitPrice * (quantity + summary.progress.piecesToNext) * 100) / 100)}
                  </dd>
                </div>
              ) : null}
              {summary.totalSavings !== null ? (
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-mint-700">Quantity savings</dt>
                  <dd className="font-bold text-mint-700">{formatInr(summary.totalSavings)}</dd>
                </div>
              ) : null}
              {summary.savingsVersusMrp !== null ? (
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-mint-700">You save vs MRP</dt>
                  <dd className="font-bold text-mint-700">{formatInr(summary.savingsVersusMrp)}</dd>
                </div>
              ) : null}
              <div className="mt-1 flex items-baseline justify-between gap-2 border-t border-slate-100 pt-1.5">
                <dt className="text-sm font-bold text-slate-900">Total payable</dt>
                <dd className="text-base font-bold text-primary-700">{formatInr(payable)}</dd>
              </div>
            </dl>
            {summary.progress.next && summary.progress.piecesToNext ? (
              <button
                type="button"
                onClick={() => setQuantitySafe(quantity + (summary.progress.piecesToNext ?? 0))}
                disabled={pending}
                className="mt-2 flex min-h-11 w-full items-center justify-center gap-1 rounded-xl border border-primary-200 bg-primary-50 px-3 text-[11px] font-bold text-primary-800 transition hover:border-primary-300 disabled:opacity-50"
              >
                Add {summary.progress.piecesToNext} more to unlock {summary.progress.next.discountPercent ?? 0}% off
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
            <p className="mt-1.5 text-[10px] leading-4 text-slate-500">
              GST inclusive. Final pricing is re-checked by the server when the cart and order are saved.
            </p>
          </section>

          {pack.inCartQuantity && pack.inCartQuantity > 0 ? (
            <p className="mt-2 rounded-xl bg-mint-50 px-3 py-2 text-[11px] font-medium text-mint-800">
              Already in your cart: {pack.inCartQuantity} pcs. Saving here sets the line to the quantity above.
            </p>
          ) : null}
        </div>

        {/* ------------------------------------------------------------ footer */}
        <footer className="border-t border-slate-100 bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-5">
          {error ? (
            <p role="alert" className="mb-2 flex items-start gap-1 text-[11px] font-semibold text-primary-700">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {error}
            </p>
          ) : null}
          {done !== null ? (
            <p role="status" className="mb-2 flex items-center gap-1 text-[11px] font-semibold text-mint-700">
              <Check className="h-3.5 w-3.5" aria-hidden="true" /> {done} {summary.unitLabel} saved to your cart.
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Total</p>
              <p className="text-lg font-bold leading-tight text-slate-900">{formatInr(payable)}</p>
            </div>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="flex h-12 min-w-[9.5rem] items-center justify-center gap-1.5 rounded-xl bg-action-600 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-action-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
              )}
              {pending ? 'Saving…' : mode === 'update' ? 'Update cart' : 'Add to Cart'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

/**
 * The trigger copy for a card button, so every surface says the same thing:
 * the customer is opening a quantity chooser, not adding one piece.
 */
export function quantityTriggerLabel(productName: string): string {
  return `Choose quantity for ${productName}`;
}
