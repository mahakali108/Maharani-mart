import { Coins, ShieldCheck } from 'lucide-react';
import { COIN_SYMBOL } from '@/lib/coins/math';
import { formatInr, paiseToRupees } from '@/lib/retailer/format';

/** Informational panel: redemption is opt-in in the checkout form below. */
export function CoinsCheckoutSummary({ orderTotalPaise }: { orderTotalPaise: number }) {
  return (
    <section aria-label="Optional Coins" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-slate-100 bg-amber-50/70 px-4 py-3.5 sm:px-5">
        <span aria-hidden="true" className="text-base leading-none">{COIN_SYMBOL}</span>
        <Coins className="h-4 w-4 text-amber-700" aria-hidden="true" />
        <h2 className="text-sm font-bold text-slate-900">Optional Coins</h2>
      </div>
      <dl className="space-y-3 p-4 text-xs sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-slate-600">Order total</dt>
          <dd className="font-bold text-slate-900">{formatInr(paiseToRupees(orderTotalPaise))}</dd>
        </div>
        <p className="flex items-start gap-1.5 text-[10px] leading-4 text-slate-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint-600" aria-hidden="true" />
          <span>Coins are not applied by default. You can opt in below; if the Coins service is unavailable, your order can still proceed without redemption.</span>
        </p>
      </dl>
    </section>
  );
}
