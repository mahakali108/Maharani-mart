import Link from 'next/link';
import { ShieldCheck, PackageSearch, Truck, Wallet } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getSellerContext } from '@/lib/seller/context';
import { SellerNotice } from '@/app/seller/layout';

/**
 * Seller dashboard.
 *
 * The single most important thing on this screen is the verification state,
 * because it is the difference between "you can sell" and "nothing of yours is
 * purchasable". It is stated in full rather than as a badge, and it never says a
 * seller is verified unless a review is approved AND unexpired.
 */

export const dynamic = 'force-dynamic';

interface SubOrderRow {
  id: string;
  status: string;
  payable_paise: number;
  fulfilment_type: string;
  created_at?: string;
}

export default async function SellerDashboardPage() {
  const seller = await getSellerContext();
  const supabase = await createClient();

  // RLS already scopes these to the caller's seller. The explicit `.eq` states
  // which seller the numbers are about, so a loosened policy cannot silently
  // widen them.
  //
  // The `seller_id` filter on `sub_orders` is also a CORRECTNESS point, not just
  // a scope: a Maharani-fulfilled third-party child is routed to the seller but
  // carries `fulfilment_type = 'maharani'`, and the platform's own child has a
  // NULL seller. Filtering by seller excludes the platform's child and keeps the
  // payable figure the seller's own.
  const [{ data: offersData }, { data: subOrdersData }] = await Promise.all([
    supabase
      .from('seller_offers' as never)
      .select('id, is_active, moderation_status, stock_quantity, fulfilment_type')
      .eq('seller_id', seller.sellerId),
    supabase
      .from('sub_orders' as never)
      .select('id, status, payable_paise, fulfilment_type')
      .eq('seller_id', seller.sellerId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  const offers = (offersData ?? []) as unknown as {
    id: string;
    is_active: boolean;
    moderation_status: string;
    stock_quantity: number | null;
    fulfilment_type: string;
  }[];
  const subOrders = (subOrdersData ?? []) as unknown as SubOrderRow[];

  const live = offers.filter((offer) => offer.is_active && offer.moderation_status === 'approved');
  const pendingModeration = offers.filter((offer) => offer.moderation_status === 'pending');
  const awaitingFulfilment = subOrders.filter((row) =>
    ['pending', 'confirmed', 'processing', 'packed'].includes(row.status),
  );
  const payablePaise = subOrders
    .filter((row) => row.status !== 'cancelled')
    .reduce((sum, row) => sum + Number(row.payable_paise ?? 0), 0);

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold text-slate-900">Dashboard</h1>

      {!seller.tradeEligible ? (
        <SellerNotice tone="warning" title="You cannot trade yet">
          {seller.status === 'pending'
            ? 'Your business record is pending review. Until a Super Admin approves your evidence review, none of your products can be listed or ordered, and this is enforced by the database — not by this screen.'
            : seller.status === 'suspended'
              ? 'Your selling rights are suspended. Contact the marketplace administrator with the reason recorded on your account.'
              : seller.status === 'rejected'
                ? 'Your application was rejected. Contact the marketplace administrator to find out what evidence is missing.'
                : `Your business is marked active, but your compliance review is "${seller.reviewStatus ?? 'missing'}". Trading is blocked until an approved, unexpired review exists.`}
          {!seller.agreementCurrent ? (
            <> You must also accept the current Seller Agreement before an offer can go live.</>
          ) : null}
        </SellerNotice>
      ) : seller.marketplaceOpen ? (
        <SellerNotice tone="success" title="You are verified and can trade">
          Your approved products can be listed and ordered by retailers.
        </SellerNotice>
      ) : (
        <SellerNotice tone="info" title="You are verified, but the marketplace is not open">
          Your own verification is complete. New third-party offers stay unpublished until the marketplace launch
          approvals are recorded, which is a platform-level decision — not something missing on your side.
        </SellerNotice>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon={ShieldCheck} label="Live offers" value={String(live.length)} tone="mint" />
        <Stat icon={PackageSearch} label="Awaiting moderation" value={String(pendingModeration.length)} tone="amber" />
        <Stat icon={Truck} label="Orders to fulfil" value={String(awaitingFulfilment.length)} tone="slate" />
        <Stat
          icon={Wallet}
          label="Payable, collected by you"
          value={`₹${(payablePaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          tone="slate"
        />
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold text-slate-900">How payment works for your orders</h2>
        <p className="mt-1 text-xs leading-5 text-slate-600">
          You are paid by the retailer, directly. Maha Bazar by Maharani does not collect buyer payments, holds no
          balance for you and does not settle on your behalf. Cash on delivery is the default method: the customer
          pays you when the goods arrive, and an administrator records that you confirmed receipt. If your shop
          already has an account arrangement with a retailer, that payment is recorded against their account with
          you. Coins are a platform promotional balance applied to the retailer&apos;s order; they are not money and
          are never cashed out to you.
        </p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Recent orders routed to you</h2>
          <Link href="/seller/orders" className="text-xs font-semibold text-primary-700 underline">
            View all
          </Link>
        </div>
        {subOrders.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No orders yet. Orders appear here only for lines that are yours — another seller&apos;s goods never
            appear on your account.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 text-xs">
            {subOrders.slice(0, 5).map((row) => (
              <li key={row.id} className="flex items-center justify-between py-2">
                <span className="font-mono text-[11px] text-slate-500">{row.id.slice(0, 8)}</span>
                <span className="font-semibold text-slate-700">{row.status}</span>
                <span className="text-slate-600">
                  ₹{(Number(row.payable_paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof ShieldCheck;
  label: string;
  value: string;
  tone: 'mint' | 'amber' | 'slate';
}) {
  const tones = {
    mint: 'text-mint-700 bg-mint-50',
    amber: 'text-amber-700 bg-amber-50',
    slate: 'text-slate-700 bg-slate-100',
  } as const;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className={`mb-2 inline-flex h-8 w-8 items-center justify-center rounded ${tones[tone]}`}>
        <Icon className="h-4 w-4" />
      </div>
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className="text-xl font-bold text-slate-900">{value}</p>
    </div>
  );
}
