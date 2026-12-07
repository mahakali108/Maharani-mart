import 'server-only';

import { cache } from 'react';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * THE SELLER'S OWN CONTEXT (multi-seller marketplace, migration 0126)
 * =================================================================
 * Everything a seller surface needs, resolved ONCE per request and scoped to
 * exactly one seller.
 *
 * WHY THE SCOPING IS EXPLICIT HERE AS WELL AS IN RLS
 *   RLS already restricts `sellers`, `seller_offers` and `sub_orders` to the
 *   caller's own `seller_members` row. This module does not weaken that — it
 *   depends on it. The point of resolving the seller id explicitly is different:
 *   a server component that renders "my offers" must be unable to render
 *   ANOTHER seller's offers even if a future policy is loosened, and the query
 *   should say which seller it means rather than relying on an implicit filter.
 *
 *   `seller_members` has `uq_seller_members_profile` (0062), so a profile belongs
 *   to at most one seller. If that ever changes, this module refuses rather than
 *   picking one arbitrarily.
 *
 * WHAT IT DOES NOT DO
 *   It never consults another seller's row, never derives "eligible" from a peer,
 *   and never treats the platform's own verification as the seller's.
 */

export interface SellerContext {
  user: Awaited<ReturnType<typeof requireUser>>;
  sellerId: string;
  businessName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  gstin: string | null;
  pan: string | null;
  addressLine: string | null;
  status: 'pending' | 'active' | 'rejected' | 'suspended';
  /** Approved AND unexpired evidence review. The only thing that permits trade. */
  tradeEligible: boolean;
  reviewStatus: string | null;
  reviewExpiresAt: string | null;
  /** The seller's owner has accepted the current Seller Agreement (0095/0098). */
  agreementCurrent: boolean;
  /** Whether the marketplace launch gate is open for third-party offers (0098). */
  marketplaceOpen: boolean;
}

interface SellerRow {
  id: string;
  business_name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  gstin: string | null;
  pan: string | null;
  address_line: string | null;
  status: 'pending' | 'active' | 'rejected' | 'suspended';
}

interface ReviewRow {
  review_status: string;
  expires_at: string | null;
}

function isEligible(review: ReviewRow | null): boolean {
  if (!review || review.review_status !== 'approved') return false;
  return !review.expires_at || new Date(review.expires_at).getTime() > Date.now();
}

export const getSellerContext = cache(async (): Promise<SellerContext> => {
  const user = await requireUser();
  if (user.role !== 'seller') redirect('/unauthorized');

  const supabase = await createClient();

  const { data: memberships } = await supabase
    .from('seller_members' as never)
    .select('seller_id')
    .eq('profile_id', user.id);

  const rows = (memberships ?? []) as unknown as { seller_id: string }[];
  if (rows.length === 0) {
    // A seller-role profile with no seller record is a data fault, not a state
    // to paper over: an empty workspace would read as "you have no products".
    redirect('/unauthorized?reason=seller_record_missing');
  }
  if (rows.length > 1) {
    // `uq_seller_members_profile` makes this impossible. Refusing beats guessing.
    redirect('/unauthorized?reason=seller_membership_ambiguous');
  }

  const sellerId = rows[0]!.seller_id;

  const [{ data: sellerData }, { data: reviewData }, { data: agreementData }, { data: gateData }] =
    await Promise.all([
      supabase
        .from('sellers' as never)
        .select('id, business_name, contact_name, email, phone, gstin, pan, address_line, status')
        .eq('id', sellerId)
        .maybeSingle<SellerRow>(),
      supabase
        .from('seller_compliance_reviews' as never)
        .select('review_status, expires_at')
        .eq('seller_id', sellerId)
        .maybeSingle<ReviewRow>(),
      // Both of these are service_role-only / member-scoped SECURITY DEFINER
      // functions. A failure is treated as FALSE: an unknown agreement state must
      // never be reported as accepted.
      supabase.rpc('seller_agreement_is_current' as never, { p_seller_id: sellerId } as never),
      supabase.rpc('seller_offer_gate_status' as never, { p_seller_id: sellerId } as never),
    ]);

  const seller = sellerData as SellerRow | null;
  if (!seller) redirect('/unauthorized?reason=seller_record_missing');

  const review = (reviewData as ReviewRow | null) ?? null;
  const gate = (gateData as { marketplace_open?: boolean } | null) ?? null;

  return {
    user,
    sellerId,
    businessName: seller.business_name,
    contactName: seller.contact_name,
    email: seller.email,
    phone: seller.phone,
    gstin: seller.gstin,
    pan: seller.pan,
    addressLine: seller.address_line,
    status: seller.status,
    tradeEligible: seller.status === 'active' && isEligible(review),
    reviewStatus: review?.review_status ?? null,
    reviewExpiresAt: review?.expires_at ?? null,
    agreementCurrent: agreementData === true,
    marketplaceOpen: gate?.marketplace_open === true,
  };
});
