import { createClient } from '@/lib/supabase/server';
import { formatIndiaDate } from '@/lib/datetime/india';
import { getSellerContext } from '@/lib/seller/context';
import { SellerNotice } from '@/app/seller/layout';

/**
 * A seller's own order lines.
 *
 * SCOPE IS THE WHOLE POINT. A seller sees the `sub_orders` child that carries its
 * own `seller_id` — never the parent order's full contents, never another
 * seller's child in the same basket, and never a customer's contact or address
 * beyond what is needed to fulfil that child. A basket containing two sellers'
 * goods is two independent commercial relationships, and each seller must not
 * learn the other's terms.
 *
 * PAYMENT: what is shown is the amount payable TO THE SELLER, collected by the
 * seller. Maha Bazar by Maharani holds no balance for the seller and settles
 * nothing; there is no platform payout column because there is no platform
 * payout.
 */

export const dynamic = 'force-dynamic';

interface SubOrderRow {
  id: string;
  parent_order_id: string;
  status: string;
  fulfilment_type: 'seller' | 'maharani';
  gross_paise: number;
  gst_paise: number;
  coupon_share_paise: number;
  coins_share_paise: number;
  payable_paise: number;
  created_at: string;
}

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700',
  confirmed: 'bg-sky-50 text-sky-700',
  processing: 'bg-sky-50 text-sky-700',
  shipped: 'bg-sky-100 text-sky-800',
  delivered: 'bg-mint-50 text-mint-700',
  cancelled: 'bg-slate-100 text-slate-600',
  returned: 'bg-primary-50 text-primary-700',
  failed: 'bg-primary-50 text-primary-700',
};

const money = (paise: number) =>
  `₹${(Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function SellerOrdersPage() {
  const seller = await getSellerContext();
  const supabase = await createClient();

  const { data } = await supabase
    .from('sub_orders' as never)
    .select('id, parent_order_id, status, fulfilment_type, gross_paise, gst_paise, coupon_share_paise, coins_share_paise, payable_paise, created_at')
    .eq('seller_id', seller.sellerId)
    .order('created_at', { ascending: false })
    .limit(200);

  const rows = (data ?? []) as unknown as SubOrderRow[];

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold text-slate-900">Orders</h1>

      <SellerNotice tone="info" title="These are your lines only">
        A basket can contain goods from more than one seller. You see the child order that routes your own goods,
        not the rest of the basket: another seller&apos;s prices, discounts and quantities are not yours to see.
      </SellerNotice>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-slate-700">No orders yet</p>
          <p className="mt-1 text-xs text-slate-500">
            When a retailer orders your stock, the order appears here with the amount payable to you.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Order</th>
                <th className="px-3 py-2">Placed</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Goods value</th>
                <th className="px-3 py-2">Tax in that value</th>
                <th className="px-3 py-2">Adjustments</th>
                <th className="px-3 py-2">Payable to you</th>
                <th className="px-3 py-2">Fulfilment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                    {row.parent_order_id.slice(0, 8).toUpperCase()}
                    <span className="ml-1 text-slate-400">/{row.id.slice(0, 4)}</span>
                  </td>
                  <td className="px-3 py-2 text-slate-600">{formatIndiaDate(row.created_at)}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        STATUS_STYLES[row.status] ?? 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-700">{money(row.gross_paise)}</td>
                  <td className="px-3 py-2 text-slate-600">{money(row.gst_paise)}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {money(row.coupon_share_paise)} coupon
                    <br />
                    {money(row.coins_share_paise)} Coins
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-900">{money(row.payable_paise)}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {row.fulfilment_type === 'seller' ? 'You dispatch' : 'Platform fulfils, your goods'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <SellerNotice tone="warning" title="About the payable figure">
        The &quot;payable to you&quot; column is what the retailer owes YOU for your goods after the platform&apos;s
        promotional adjustments. Maha Bazar by Maharani does not collect it, does not hold it and does not pay it
        out. Coins shown here are a platform promotional balance applied to the retailer&apos;s order; they are not
        money you receive, and they are never cashed out to you. The tax figure is the tax already contained in the
        goods value, using the rate recorded on the product — it is not a statement that your GST registration has
        been verified.
      </SellerNotice>
    </div>
  );
}
