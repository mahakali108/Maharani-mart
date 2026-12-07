import { createClient } from '@/lib/supabase/server';
import { getSellerContext } from '@/lib/seller/context';
import { SellerNotice } from '@/app/seller/layout';

/**
 * A seller's own products and stock.
 *
 * Read-only by design for this release: the write path exists in the database
 * (`seller_set_offer_stock`, `seller_replace_offer_tiers`, granted by 0126) but a
 * half-built editor that lets a seller change a price the platform has not
 * moderated is worse than no editor. What this page DOES do is make each offer's
 * real state legible, because "my product is live" and "my product is pending
 * moderation" are different facts and a seller must be able to see which applies.
 */

export const dynamic = 'force-dynamic';

interface OfferRow {
  id: string;
  fulfilment_type: 'seller' | 'maharani';
  unit_price_paise: number;
  moq: number;
  stock_quantity: number | null;
  is_active: boolean;
  moderation_status: string;
  product_id: string;
  pack_id: string;
}

interface PackRow {
  id: string;
  pack_name: string;
  is_active: boolean;
  products: { name: string; gst_percent: number } | null;
}

const MODERATION_COPY: Record<string, string> = {
  pending: 'Awaiting platform moderation — retailers cannot see or order it yet.',
  approved: 'Approved by the platform.',
  rejected: 'Rejected by the platform. Correct the listing and resubmit.',
  withdrawn: 'Withdrawn.',
};

export default async function SellerOffersPage() {
  const seller = await getSellerContext();
  const supabase = await createClient();

  const { data } = await supabase
    .from('seller_offers' as never)
    .select('id, fulfilment_type, unit_price_paise, moq, stock_quantity, is_active, moderation_status, product_id, pack_id')
    .eq('seller_id', seller.sellerId)
    .order('created_at', { ascending: false })
    .limit(200);

  const offers = (data ?? []) as unknown as OfferRow[];
  const packIds = [...new Set(offers.map((offer) => offer.pack_id))];

  const { data: packData } = packIds.length
    ? await supabase
        .from('product_packs')
        .select('id, pack_name, is_active, products ( name, gst_percent )')
        .in('id', packIds)
    : { data: [] };
  const packById = new Map(
    ((packData ?? []) as unknown as PackRow[]).map((pack) => [pack.id, pack]),
  );

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold text-slate-900">Products &amp; stock</h1>

      {!seller.tradeEligible ? (
        <SellerNotice tone="warning" title="Your listings are not purchasable">
          This is not a display problem. The database refuses an offer from a seller without its own approved,
          unexpired compliance review, and refuses an order line that names one. Completing your review is what
          changes it.
        </SellerNotice>
      ) : null}

      {offers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-slate-700">No offers on your account yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Offers are the packs you supply, with your own price, minimum quantity and stock. Each one is moderated
            by the platform before a retailer can see it.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2">Your price</th>
                <th className="px-3 py-2">MOQ</th>
                <th className="px-3 py-2">Stock</th>
                <th className="px-3 py-2">Moderation</th>
                <th className="px-3 py-2">Sellable now</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {offers.map((offer) => {
                const pack = packById.get(offer.pack_id);
                const product = pack?.products ?? null;
                const sellable =
                  seller.tradeEligible &&
                  offer.is_active &&
                  offer.moderation_status === 'approved' &&
                  (pack?.is_active ?? false) &&
                  (offer.fulfilment_type !== 'seller' || (offer.stock_quantity ?? 0) >= offer.moq);
                return (
                  <tr key={offer.id}>
                    <td className="px-3 py-2">
                      <p className="font-semibold text-slate-900">{product?.name ?? 'Unavailable product'}</p>
                      <p className="text-slate-500">{pack?.pack_name ?? '—'}</p>
                      {product ? (
                        <p className="text-[11px] text-slate-400">GST rate recorded: {product.gst_percent}%</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      ₹{(Number(offer.unit_price_paise) / 100).toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                    <td className="px-3 py-2 text-slate-700">{offer.moq} pcs</td>
                    <td className="px-3 py-2 text-slate-700">
                      {offer.fulfilment_type === 'seller' ? `${offer.stock_quantity ?? 0} pcs` : 'Platform stock'}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                          offer.moderation_status === 'approved'
                            ? 'bg-mint-50 text-mint-700'
                            : offer.moderation_status === 'pending'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {offer.moderation_status}
                      </span>
                      <p className="mt-1 max-w-[18rem] text-[11px] leading-4 text-slate-500">
                        {MODERATION_COPY[offer.moderation_status] ?? offer.moderation_status}
                      </p>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`font-semibold ${sellable ? 'text-mint-700' : 'text-slate-500'}`}
                      >
                        {sellable ? 'Yes' : 'No'}
                      </span>
                      {!offer.is_active ? (
                        <p className="text-[11px] text-slate-500">Listing is switched off.</p>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <SellerNotice tone="info" title="What a seller cannot change from here">
        Prices and stock are your own; the platform sets a floor under each pack and moderates every listing. Goods
        must also hold their own approved product compliance review — one seller&apos;s approval never covers
        another seller&apos;s product, and your verification never substitutes for the product&apos;s.
      </SellerNotice>
    </div>
  );
}
