import { getSellerContext } from '@/lib/seller/context';
import { formatIndiaDate } from '@/lib/datetime/india';
import { SellerNotice } from '@/app/seller/layout';

/**
 * A seller's own business identity.
 *
 * READ-ONLY, AND THAT IS THE PROTECTION. A seller that could edit its own GSTIN,
 * business name or registered address after a Super Admin verified them would be
 * able to change the identity behind an approval without a new review. The
 * database agrees: 0086 refuses to change an approved review's underlying facts,
 * and 0062 requires a signed-in reviewer for a status transition.
 *
 * Every value here is labelled with what it actually is. A GSTIN on this page is
 * the number the seller CLAIMED; whether it has been verified is answered by the
 * review state, not by the field being non-empty.
 */

export const dynamic = 'force-dynamic';

const REVIEW_COPY: Record<string, string> = {
  pending: 'Your review has not been submitted yet.',
  submitted: 'Your evidence has been submitted and is awaiting a decision.',
  approved: 'Your evidence has been reviewed and approved.',
  rejected: 'Your review was rejected.',
  correction_required: 'The reviewer needs a correction before this can be approved.',
  expired: 'Your approval has expired.',
};

export default async function SellerProfilePage() {
  const seller = await getSellerContext();

  const rows: { label: string; value: string | null; note?: string }[] = [
    {
      label: 'Registered business name',
      value: seller.businessName,
      note: 'This is the name retailers see as the seller of the goods. It must not imply that Maha Bazar by Maharani is the seller.',
    },
    { label: 'Account owner', value: seller.contactName },
    { label: 'Owner email', value: seller.email, note: 'Used for sign-in invitations only.' },
    { label: 'Owner mobile', value: seller.phone },
    {
      label: 'GSTIN',
      value: seller.gstin,
      note: 'The number you supplied. It is NOT marked verified here — only the business-identity review can establish that, and this page never asserts it on your behalf.',
    },
    { label: 'PAN', value: seller.pan, note: 'As supplied. Verified only through the review.' },
    { label: 'Registered address', value: seller.addressLine },
  ];

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold text-slate-900">Business profile</h1>

      <div className="rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="w-56 px-4 py-3 align-top font-semibold text-slate-700">
                  {row.label}
                </th>
                <td className="px-4 py-3 align-top text-slate-900">
                  {row.value ? (
                    <span className="font-mono text-[12px]">{row.value}</span>
                  ) : (
                    <span className="text-slate-400">Not supplied</span>
                  )}
                  {row.note ? (
                    <p className="mt-1 max-w-xl text-[11px] leading-4 text-slate-500">{row.note}</p>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold text-slate-900">Verification and agreement</h2>
        <dl className="mt-2 grid gap-3 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-semibold text-slate-500">Compliance review</dt>
            <dd className="mt-0.5 text-slate-900">
              {seller.reviewStatus ? (REVIEW_COPY[seller.reviewStatus] ?? seller.reviewStatus) : 'No review exists yet.'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-500">Review expiry</dt>
            <dd className="mt-0.5 text-slate-900">
              {seller.reviewExpiresAt ? formatIndiaDate(seller.reviewExpiresAt) : 'No expiry recorded.'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-500">Seller Agreement</dt>
            <dd className="mt-0.5 text-slate-900">
              {seller.agreementCurrent ? 'Current version accepted.' : 'Current version NOT accepted — offers cannot go live.'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-500">Trading</dt>
            <dd className={`mt-0.5 font-semibold ${seller.tradeEligible ? 'text-mint-700' : 'text-amber-700'}`}>
              {seller.tradeEligible ? 'Permitted' : 'Not permitted'}
            </dd>
          </div>
        </dl>
      </div>

      <SellerNotice tone="info" title="Why these fields are read-only">
        A verified business identity is what a retailer relied on when they ordered. Letting you change your name,
        GSTIN or address after approval would change the identity behind that approval without a new review, so the
        database requires a correction cycle instead: contact the marketplace administrator, who reopens the review
        and records who decided what.
      </SellerNotice>
    </div>
  );
}
