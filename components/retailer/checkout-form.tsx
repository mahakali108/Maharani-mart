'use client';

import { useState, useTransition } from 'react';
import { CheckCircle2, Loader2, LockKeyhole, MapPin } from 'lucide-react';
import { placeOrderAction } from '@/lib/retailer/checkout-actions';
import { useCheckoutAddress } from '@/components/retailer/checkout-address-context';
import type { AddressCoverage } from '@/components/retailer/checkout-address-selector';

export interface CheckoutFormProps {
  grandTotal: number;
  subtotal?: number;
  gstTotal?: number;
  /** Server-validated coupon discount (0051); 0 when none applies. */
  couponDiscount?: number;
  couponCode?: string | null;
  itemCount?: number;
  /** True when a cart line cannot be priced (e.g. an unpriced loose remainder). */
  disabled?: boolean;
  coverage: Record<string, AddressCoverage>;
}

export function CheckoutForm({
  grandTotal,
  subtotal,
  gstTotal,
  couponDiscount = 0,
  couponCode = null,
  itemCount,
  disabled = false,
  coverage,
}: CheckoutFormProps) {
  const [notes, setNotes] = useState('');
  const [useCoins, setUseCoins] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // Selected saved-address id (null = no approved delivery address selected).
  // The server re-resolves and snapshots it in placeOrderAction.
  const { selectedAddressId } = useCheckoutAddress();
  const selectedCoverage = selectedAddressId ? coverage[selectedAddressId] : undefined;
  const deliveryBlocker = selectedCoverage
    ? selectedCoverage.blocker
    : 'Add and select a saved delivery address with an approved district, state and PIN.';

  function handlePlaceOrder() {
    if (disabled || deliveryBlocker) return;
    setError(null);
    startTransition(async () => {
      const result = await placeOrderAction(notes, selectedAddressId ?? undefined, useCoins);
      if (result && 'error' in result) setError(result.error ?? 'Failed to place order.');
    });
  }

  return (
    <section
      aria-label="Place order"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3.5">
        <MapPin className="h-4 w-4 text-primary-600" aria-hidden="true" />
        <h2 className="text-sm font-bold text-slate-900">Delivery notes</h2>
      </div>
      <div className="space-y-4 p-4">
        <div>
          <label
            htmlFor="notes"
            className="mb-1.5 block text-[9px] font-bold uppercase tracking-wider text-slate-500"
          >
            Notes for this order (optional)
          </label>
          <textarea
            id="notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            placeholder="Preferred delivery time, landmark or special instructions"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-primary-300 focus:ring-2 focus:ring-primary-100"
          />
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 text-xs">
          <input
            type="checkbox"
            checked={useCoins}
            onChange={(event) => setUseCoins(event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-emerald-600"
          />
          <span>
            <span className="block font-semibold text-slate-900">Use available Coins for this order (optional)</span>
            <span className="mt-0.5 block text-slate-500">Off by default. Your order will still be placed if the optional Coins service is unavailable.</span>
          </span>
        </label>

        {itemCount || subtotal !== undefined ? (
          <div className="rounded-xl bg-slate-50 p-3 text-[10px] text-slate-500 space-y-1">
            {itemCount ? (
              <div className="flex justify-between">
                <span>Items to place</span>
                <span className="font-bold text-slate-800">
                  {itemCount} line item{itemCount === 1 ? '' : 's'}
                </span>
              </div>
            ) : null}
            {subtotal !== undefined ? (
              <div className="flex justify-between">
                <span>Items total</span>
                <span className="font-semibold text-slate-700">₹{(subtotal + (gstTotal ?? 0)).toFixed(2)}</span>
              </div>
            ) : null}
            {couponDiscount > 0 ? (
              <div className="flex justify-between">
                <span>Coupon {couponCode ? `· ${couponCode}` : ''}</span>
                <span className="font-semibold text-mint-700">−₹{couponDiscount.toFixed(2)}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {deliveryBlocker ? (
          <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900">{deliveryBlocker}</p>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-primary-200 bg-primary-50 px-3 py-2.5 text-[10px] font-medium text-primary-700"
          >
            {error}
          </div>
        ) : null}

        <button
          type="button"
          onClick={handlePlaceOrder}
          disabled={isPending || disabled || Boolean(deliveryBlocker)}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 focus-visible:ring-offset-2 disabled:opacity-60"
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          )}
          {isPending ? 'Placing order…' : `Place order · ₹${grandTotal.toFixed(2)}`}
        </button>
        <p className="flex items-start justify-center gap-1.5 text-center text-[9px] leading-4 text-slate-400">
          <LockKeyhole className="mt-0.5 h-3 w-3 shrink-0 text-mint-600" aria-hidden="true" />
          <span>
            By placing this order, prices, MOQ, order totals, Coins, delivery coverage and availability will be securely rechecked on the server. Tax treatment is not verified, and this order confirmation is not a tax invoice.
          </span>
        </p>
      </div>
    </section>
  );
}
