import { ShieldCheck, Store, TriangleAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { formatIndiaDate } from '@/lib/datetime/india';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card } from '@/components/ui/card';
import { AdminEmptyState } from '@/components/admin/empty-state';
import {
  InviteSellerButton,
  RegisterSellerForm,
  SellerSuspensionControl,
} from '@/components/admin/seller-onboarding-forms';

/**
 * SELLERS — marketplace administration (multi-seller, migration 0126)
 * ================================================================
 * One row per independent seller. The three facts that matter are shown
 * separately, because conflating them is how an unverified seller gets treated
 * as verified:
 *
 *   1. the seller's own business identity (name, GSTIN/PAN — a CLAIM),
 *   2. whether its evidence review is approved and unexpired  → may it trade,
 *   3. whether it has a working login (an invitation was consumed).
 *
 * Nothing on this page verifies anybody. Verification happens through the
 * evidenced review workflow (`seller_compliance_reviews`), recorded against the
 * seller that supplied the evidence. A seller can never approve itself, and one
 * seller's approval never extends to another.
 */

export const dynamic = 'force-dynamic';

type SellerStatus = 'pending' | 'active' | 'rejected' | 'suspended';

interface SellerRow {
  id: string;
  business_name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  gstin: string | null;
  pan: string | null;
  status: SellerStatus;
  created_at: string;
}

interface ReviewRow {
  seller_id: string;
  review_status: string;
  expires_at: string | null;
  reviewed_at: string | null;
}

interface MemberRow {
  seller_id: string;
}

const STATUS_STYLES: Record<SellerStatus, string> = {
  pending: 'bg-amber-50 text-amber-700',
  active: 'bg-mint-50 text-mint-700',
  rejected: 'bg-slate-100 text-slate-600',
  suspended: 'bg-primary-50 text-primary-700',
};

const STATUS_LABELS: Record<SellerStatus, string> = {
  pending: 'Pending review',
  active: 'Trading',
  rejected: 'Rejected',
  suspended: 'Suspended',
};

const REVIEW_LABELS: Record<string, string> = {
  pending: 'Not submitted',
  submitted: 'Submitted — awaiting decision',
  approved: 'Approved',
  rejected: 'Rejected',
  correction_required: 'Correction required',
  expired: 'Expired',
};

/** A review counts only while it is approved AND has not expired. */
function isTradeEligible(review: ReviewRow | undefined): boolean {
  if (!review || review.review_status !== 'approved') return false;
  return !review.expires_at || new Date(review.expires_at).getTime() > Date.now();
}

function expiryNote(review: ReviewRow | undefined): string {
  if (!review) return 'No evidence review exists. This seller cannot list or sell anything.';
  if (review.review_status !== 'approved') return REVIEW_LABELS[review.review_status] ?? review.review_status;
  if (!review.expires_at) return 'Approved, no expiry recorded.';
  // India calendar date, from the shared helper: the server may run in any
  // timezone, and an expiry rendered a day early would wrongly say a seller
  // cannot trade.
  const expires = new Date(review.expires_at);
  const shown = formatIndiaDate(expires, review.expires_at);
  return expires.getTime() > Date.now()
    ? `Approved until ${shown}.`
    : `Approval expired on ${shown}. Trading is blocked.`;
}

export default async function AdminSellersPage() {
  await requirePagePermission('sellers.manage');
  const supabase = await createClient();

  const { data: sellersData } = await supabase
    .from('sellers' as never)
    .select('id, business_name, contact_name, email, phone, gstin, pan, status, created_at')
    .order('created_at', { ascending: false })
    .limit(200);

  const sellers = (sellersData ?? []) as unknown as SellerRow[];
  const ids = sellers.map((seller) => seller.id);

  // Three plain reads merged in JS, deliberately not PostgREST embeds: a strict
  // to-one embed that cannot resolve silently drops the WHOLE row, which on this
  // page would hide a seller that needs attention.
  const [{ data: reviewsData }, { data: membersData }] = await Promise.all([
    ids.length
      ? supabase
          .from('seller_compliance_reviews' as never)
          .select('seller_id, review_status, expires_at, reviewed_at')
          .in('seller_id', ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase.from('seller_members' as never).select('seller_id').in('seller_id', ids)
      : Promise.resolve({ data: [] }),
  ]);

  const reviewBySeller = new Map<string, ReviewRow>(
    ((reviewsData ?? []) as unknown as ReviewRow[]).map((review) => [review.seller_id, review]),
  );
  const sellersWithLogin = new Set(
    ((membersData ?? []) as unknown as MemberRow[]).map((member) => member.seller_id),
  );

  const trading = sellers.filter((seller) => seller.status === 'active').length;
  const awaitingEvidence = sellers.filter(
    (seller) => seller.status === 'pending' || !isTradeEligible(reviewBySeller.get(seller.id)),
  ).length;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
          <Store className="h-5 w-5" /> Sellers
        </h1>
        <p className="text-sm text-slate-600">
          Maha Bazar by Maharani is a multi-seller marketplace. Each seller trades under its own identity, holds
          its own stock and is responsible for its own tax compliance. Sellers do not share verification, stock or
          orders.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-semibold text-slate-500">Sellers on the platform</p>
          <p className="text-2xl font-bold text-slate-900">{sellers.length}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-slate-500">Trading now</p>
          <p className="text-2xl font-bold text-mint-700">{trading}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-slate-500">Cannot trade yet</p>
          <p className="text-2xl font-bold text-amber-700">{awaitingEvidence}</p>
        </Card>
      </div>

      <Card className="p-4">
        <h2 className="mb-1 text-sm font-bold text-slate-900">Add an independent seller</h2>
        <p className="mb-3 text-xs text-slate-600">
          Creates a pending business record and reserves the owner&apos;s email. The seller cannot trade, and cannot
          see anything, until its evidence review is approved and it has accepted a login invitation.
        </p>
        <RegisterSellerForm />
      </Card>

      <Card className="overflow-hidden">
        {sellers.length === 0 ? (
          <AdminEmptyState
            icon={Store}
            title="No sellers yet"
            body="Add the first seller above. A seller is a separate business, not a department of the platform."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Seller identity</th>
                  <th className="px-3 py-2">Verification</th>
                  <th className="px-3 py-2">Trading</th>
                  <th className="px-3 py-2">Login</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sellers.map((seller) => {
                  const review = reviewBySeller.get(seller.id);
                  const eligible = isTradeEligible(review);
                  const hasLogin = sellersWithLogin.has(seller.id);
                  return (
                    <tr key={seller.id} className="align-top">
                      <td className="px-3 py-3">
                        <p className="font-semibold text-slate-900">{seller.business_name}</p>
                        {seller.contact_name ? <p className="text-slate-600">{seller.contact_name}</p> : null}
                        <p className="text-slate-500">{seller.email ?? 'No email recorded'}</p>
                        {seller.phone ? <p className="text-slate-500">{seller.phone}</p> : null}
                        <p className="mt-1 text-[11px] text-slate-400">
                          GSTIN {seller.gstin ?? 'not supplied'} · PAN {seller.pan ?? 'not supplied'}
                          <br />
                          <span className="italic">Claimed by the seller — not verified by this page.</span>
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                            eligible ? 'bg-mint-50 text-mint-700' : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          <ShieldCheck className="h-3 w-3" />
                          {eligible ? 'Verified' : 'Not verified'}
                        </span>
                        <p className="mt-1 max-w-[22rem] text-[11px] leading-4 text-slate-500">
                          {expiryNote(review)}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLES[seller.status]}`}
                        >
                          {STATUS_LABELS[seller.status]}
                        </span>
                        {seller.status === 'active' && !eligible ? (
                          <p className="mt-1 flex items-start gap-1 text-[11px] font-semibold text-amber-700">
                            <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                            Marked active, but its review does not permit trading. The database refuses its offers.
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 text-[11px] text-slate-600">
                        {hasLogin ? 'Account linked' : 'No account yet'}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col gap-2">
                          {seller.status === 'pending' && !hasLogin ? (
                            <InviteSellerButton sellerId={seller.id} />
                          ) : null}
                          <SellerSuspensionControl sellerId={seller.id} status={seller.status} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="text-sm font-bold text-slate-900">What this page cannot do</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">
          <li>
            It cannot approve a seller. Approval requires the evidenced review, recorded against the seller that
            supplied the evidence.
          </li>
          <li>
            It cannot verify a GSTIN or PAN. A number typed on this page is a claim; the business-identity review
            is what establishes it.
          </li>
          <li>
            It cannot make one seller&apos;s approval apply to another. Each seller&apos;s eligibility is checked
            separately when an offer is created and again when an order line is written.
          </li>
          <li>
            It cannot open the marketplace. Third-party offers stay unlistable until the owner and the Chartered
            Accountant have each recorded an approval.
          </li>
        </ul>
      </Card>
    </div>
  );
}
