import Link from 'next/link';
import { ArrowRight, BadgePercent, ShieldCheck } from 'lucide-react';
import { formatInr } from '@/lib/retailer/format';

export interface GstBreakdownRow {
  rate: number;
  amount: number;
}

/**
 * Presentational order summary. Every value is computed by the cart page from
 * the same effective-price / GST / savings helpers the checkout uses — this
 * card renders totals only and never recalculates anything itself.
 *
 * The retailer sees PIECE totals, never case totals. The summary rolls through
 * cart → checkout → order history using item totals, transparent discounts and a final total. The
 * `coupon` row is only present when the server revalidated the applied code
 * against the current cart — it is never trusted from the client.
 */
export function CartOrderSummary({
  subtotal,
  gstByRate,
  savings,
  grandTotal,
  orderableCount,
  checkoutBlocked = false,
  coupon = null,
}: {
  subtotal: number;
  gstByRate: GstBreakdownRow[];
  savings: number;
  grandTotal: number;
  orderableCount: number;
  /** Atomic checkout cannot silently skip a stale/unavailable cart line. */
  checkoutBlocked?: boolean;
  /** Server-validated applied coupon (0051); null when none applies. */
  coupon?: { code: string; discount: number } | null;
}) {
  const recordedTaxFieldAmount = gstByRate.reduce((sum, row) => sum + row.amount, 0);

  return (
    <section
      aria-label="Order summary"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <div className="border-b border-slate-100 bg-slate-50 px-5 py-4">
        <h2 className="text-sm font-bold text-slate-900">Order summary</h2>
        <p className="mt-0.5 text-[10px] text-slate-500">
          {orderableCount === 0
            ? 'No items ready to order yet'
            : `${orderableCount} item${orderableCount === 1 ? '' : 's'} ready to order`}
        </p>
      </div>

      <div className="space-y-3 p-5">
        <div className="flex items-baseline justify-between gap-3 text-xs text-slate-600">
          <span>Items total</span>
          <span className="text-right font-semibold text-slate-800">{formatInr(subtotal + recordedTaxFieldAmount)}</span>
        </div>
        {recordedTaxFieldAmount > 0 ? (
          <div className="flex items-baseline justify-between gap-3 text-[10px] text-amber-800">
            <span>Recorded tax field amount · unverified</span>
            <span className="text-right">{formatInr(recordedTaxFieldAmount)}</span>
          </div>
        ) : null}

        {coupon ? (
          <div className="flex items-baseline justify-between gap-3 text-xs font-semibold text-mint-700">
            <span className="flex items-center gap-1.5">
              <BadgePercent className="h-3.5 w-3.5" aria-hidden="true" />
              Coupon · {coupon.code}
            </span>
            <span className="text-right">−{formatInr(coupon.discount)}</span>
          </div>
        ) : null}

        {savings > 0 ? (
          <div className="flex items-baseline justify-between gap-3 text-xs font-semibold text-mint-700">
            <span>Savings vs MRP</span>
            <span className="text-right">−{formatInr(savings)}</span>
          </div>
        ) : null}

        <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-slate-200 pt-4">
          <span className="text-sm font-bold text-slate-900">Order total</span>
          <span className="text-right text-xl font-bold tracking-tight text-slate-950">
            {formatInr(grandTotal)}
          </span>
        </div>

        {orderableCount > 0 && !checkoutBlocked ? (
          <Link
            href="/retailer/checkout"
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2"
          >
            Proceed to checkout <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : (
          <span className="flex h-12 w-full cursor-not-allowed items-center justify-center rounded-xl bg-slate-200 px-4 text-xs font-bold text-slate-500">
            {checkoutBlocked ? 'Review unavailable items' : 'No items ready to order'}
          </span>
        )}

        <div className="flex items-center justify-center gap-1.5 text-[9px] text-slate-600">
          <ShieldCheck className="h-3.5 w-3.5 text-mint-600" aria-hidden="true" />
          Secure server-side validation
        </div>
      </div>
    </section>
  );
}
